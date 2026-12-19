require File.expand_path('../../../../test/test_helper', File.expand_path(__dir__))
require_relative '../../lib/redmine_kanban/mutation_result_builder'
require_relative '../../lib/redmine_kanban/issue_creator'
require_relative '../../lib/redmine_kanban/issue_updater'
require_relative '../../lib/redmine_kanban/issue_destroyer'

class RedmineKanbanIssueCreatorTest < ActiveSupport::TestCase
  fixtures :projects, :users, :roles, :members, :member_roles, :enabled_modules, :issues, :issue_statuses, :trackers,
           :projects_trackers, :enumerations

  class CountingMutationResultBuilder < RedmineKanban::MutationResultBuilder
    attr_reader :build_count

    def initialize(**kwargs)
      @build_count = 0
      super
    end

    def build(**kwargs)
      @build_count += 1
      super(**kwargs)
    end
  end

  def setup
    @previous_cache_store = Rails.cache
    Rails.cache = ActiveSupport::Cache::MemoryStore.new
    Rails.cache.clear
    @project = projects(:projects_001)
    @user = users(:users_002)
    @role = Role.find_by(name: 'Manager') || Role.givable.first || Role.first
    enable_kanban_module!
    grant_permissions!
    ensure_member!
  end

  def teardown
    Rails.cache = @previous_cache_store
    super
  end

  def test_single_create_builds_one_semantic_result
    creator, builder = issue_creator

    result = creator.create(params: issue_params(subject: 'single semantic create'))

    assert_equal true, result[:ok]
    assert_equal 1, builder.build_count
    assert Issue.find_by(subject: 'single semantic create')
  end

  def test_bulk_create_builds_one_semantic_result_after_all_rows_persist
    creator, builder = issue_creator
    subtasks = 50.times.map { |index| issue_params(subject: "bulk child #{index}") }

    result = creator.create_with_subtasks(
      parent_params: issue_params(subject: 'bulk semantic parent'),
      subtasks: subtasks,
      idempotency_key: 'bulk-semantic-result-once'
    )

    assert_equal true, result[:ok]
    assert_equal 1, builder.build_count
    assert_equal 1, Issue.where(subject: 'bulk semantic parent').count
    assert_equal 50, Issue.where("subject LIKE ?", 'bulk child %').count
  end

  def test_bulk_row_failure_rolls_back_without_building_a_semantic_result
    creator, builder = issue_creator
    subtasks = [
      issue_params(subject: 'rollback child 1'),
      issue_params(subject: 'rollback child 2', tracker_id: 99_999)
    ]

    result = creator.create_with_subtasks(
      parent_params: issue_params(subject: 'rollback parent'),
      subtasks: subtasks,
      idempotency_key: 'bulk-semantic-result-rollback'
    )

    assert_equal false, result[:ok]
    assert_equal 0, builder.build_count
    assert_nil Issue.find_by(subject: 'rollback parent')
    assert_nil Issue.find_by(subject: 'rollback child 1')
  end

  def test_filtered_create_returns_the_success_dto_even_when_the_issue_does_not_match
    creator, builder = issue_creator(issue_filter: RedmineKanban::BoardIssueFilter.new(q: 'different subject'))
    result = creator.create(params: issue_params(subject: 'created outside subject filter'))

    assert_equal true, result[:ok]
    assert_equal 1, builder.build_count
    assert_equal true, result.dig(:invalidations, :board_snapshot)
    assert_equal Issue.find_by!(subject: 'created outside subject filter').id, result.dig(:issue, :id)
    assert_empty result[:created_issues]
    assert_empty result[:issue_updates]
    assert_empty result[:tree_changes]
  end

  def test_filtered_bulk_create_with_existing_parent_preserves_dtos_and_idempotent_replay
    parent = build_issue(subject: 'existing filtered bulk parent')
    creator, builder = issue_creator(issue_filter: RedmineKanban::BoardIssueFilter.new(q: 'different subject'))
    args = {
      parent_params: { parent_issue_id: parent.id },
      subtasks: [issue_params(subject: 'filtered bulk created child')],
      idempotency_key: 'filtered-bulk-dto-replay'
    }

    result = creator.create_with_subtasks(**args)
    replay = creator.create_with_subtasks(**args)

    assert_equal true, result[:ok]
    assert_equal true, result.dig(:invalidations, :board_snapshot)
    assert_equal parent.id, result.dig(:issue, :id)
    assert_equal [Issue.find_by!(subject: 'filtered bulk created child').id], result[:subtasks].map { |issue| issue[:id] }
    assert_empty result[:created_issues]
    assert_empty result[:issue_updates]
    assert_empty result[:tree_changes]
    assert_equal result, replay
    assert_equal 1, builder.build_count
    assert_equal 1, Issue.where(subject: 'filtered bulk created child').count
  end

  def test_filtered_create_omits_success_dto_when_the_complete_response_exceeds_the_byte_limit
    creator, = issue_creator(issue_filter: RedmineKanban::BoardIssueFilter.new(q: 'byte limit'))
    context = creator.instance_variable_get(:@board_context)
    context.stubs(:response_byte_limit).returns(1024)
    result = creator.create(params: issue_params(subject: 'byte limit create').merge(description: 'x' * 5000))

    assert_equal true, result[:ok]
    assert_equal true, result.dig(:invalidations, :board_snapshot)
    refute result.key?(:issue)
    assert_operator result.to_json.bytesize, :<=, 1024
    assert Issue.find_by!(subject: 'byte limit create')
  end

  def test_filtered_bulk_create_omits_success_dtos_when_the_complete_response_exceeds_the_byte_limit
    creator, = issue_creator(issue_filter: RedmineKanban::BoardIssueFilter.new(q: 'bulk byte limit'))
    context = creator.instance_variable_get(:@board_context)
    context.stubs(:response_byte_limit).returns(1024)
    result = creator.create_with_subtasks(
      parent_params: issue_params(subject: 'bulk byte limit parent'),
      subtasks: [issue_params(subject: 'bulk byte limit child').merge(description: 'x' * 5000)],
      idempotency_key: 'filtered-bulk-byte-limit'
    )

    assert_equal true, result[:ok]
    assert_equal true, result.dig(:invalidations, :board_snapshot)
    refute result.key?(:issue)
    refute result.key?(:subtasks)
    assert_operator result.to_json.bytesize, :<=, 1024
    assert Issue.find_by!(subject: 'bulk byte limit parent')
    assert Issue.find_by!(subject: 'bulk byte limit child')
  end

  def test_single_create_rejects_a_parent_that_safe_attributes_discards
    parent = build_issue(subject: 'parent permission boundary')
    roles_with_permission = @user.roles_for_project(@project).select { |role| role.permissions.include?(:manage_subtasks) }
    @user.roles_for_project(@project).each { |role| role.remove_permission!(:manage_subtasks) }
    @user.reload
    creator, = issue_creator

    result = creator.create(params: issue_params(subject: 'discarded parent', parent_issue_id: parent.id, status_id: parent.status_id))

    assert_equal false, result[:ok]
    assert_equal 'PARENT_ISSUE_NOT_ALLOWED', result.dig(:error, :code)
    assert_nil Issue.find_by(subject: 'discarded parent')
  ensure
    roles_with_permission&.each { |role| role.add_permission!(:manage_subtasks) }
  end

  def test_single_create_rejects_a_status_that_safe_attributes_falls_back
    probe, denied_status = build_create_workflow_probe
    creator, = issue_creator

    result = creator.create(params: issue_params(subject: 'discarded status', tracker_id: probe.tracker_id, status_id: denied_status.id))

    assert_equal false, result[:ok]
    assert_equal 'WORKFLOW_TRANSITION_NOT_ALLOWED', result.dig(:error, :code)
    assert_nil Issue.find_by(subject: 'discarded status')
  end

  def test_bulk_status_semantic_failure_rolls_back_all_rows
    probe, denied_status = build_create_workflow_probe
    creator, builder = issue_creator

    result = creator.create_with_subtasks(
      parent_params: issue_params(subject: 'bulk semantic parent', tracker_id: probe.tracker_id, status_id: probe.status_id),
      subtasks: [
        issue_params(subject: 'bulk allowed status', tracker_id: probe.tracker_id, status_id: probe.status_id),
        issue_params(subject: 'bulk discarded status', tracker_id: probe.tracker_id, status_id: denied_status.id)
      ],
      idempotency_key: 'bulk-status-semantic-failure'
    )

    assert_equal false, result[:ok]
    assert_equal 'WORKFLOW_TRANSITION_NOT_ALLOWED', result.dig(:error, :code)
    assert_equal 1, result[:row_index]
    assert_equal 0, builder.build_count
    assert_nil Issue.find_by(subject: 'bulk semantic parent')
    assert_nil Issue.find_by(subject: 'bulk allowed status')
    assert_nil Issue.find_by(subject: 'bulk discarded status')
  end

  def test_create_child_updates_parent_can_edit_done_ratio_when_derived
    previous_issue_done_ratio = Setting.issue_done_ratio
    previous_parent_done_ratio = Setting.parent_issue_done_ratio
    Setting.issue_done_ratio = 'issue_field'
    Setting.parent_issue_done_ratio = 'derived'

    parent = build_issue(subject: 'Creator parent')
    creator = RedmineKanban::IssueCreator.new(project: @project, user: @user)

    result = creator.create(params: issue_params(subject: 'Creator first child', parent_issue_id: parent.id))

    assert_equal true, result[:ok], result.inspect
    parent_update = result[:issue_updates].find { |item| item[:id] == parent.id }
    assert_not_nil parent_update, 'Expected parent issue in issue_updates'
    assert_equal false, parent_update.dig(:permissions, :can_edit_done_ratio)
    assert_equal true, result[:created_issues].first.dig(:permissions, :can_edit_done_ratio)
  ensure
    Setting.issue_done_ratio = previous_issue_done_ratio
    Setting.parent_issue_done_ratio = previous_parent_done_ratio
  end

  def test_create_grandchild_includes_parent_and_grandparent_in_issue_updates_when_derived
    previous_issue_done_ratio = Setting.issue_done_ratio
    previous_parent_done_ratio = Setting.parent_issue_done_ratio
    Setting.issue_done_ratio = 'issue_field'
    Setting.parent_issue_done_ratio = 'derived'

    grandparent = build_issue(subject: 'Creator grandparent')
    parent = build_issue(subject: 'Creator direct parent', parent_issue_id: grandparent.id)
    grandparent.reload
    parent.reload
    initial_grandparent_lock_version = grandparent.lock_version
    initial_parent_lock_version = parent.lock_version

    creator, = issue_creator
    result = creator.create(params: issue_params(subject: 'Creator grandchild', parent_issue_id: parent.id).merge(done_ratio: 50))

    assert_equal true, result[:ok], result.inspect
    parent.reload
    grandparent.reload

    parent_update = result[:issue_updates].find { |item| item[:id] == parent.id }
    grandparent_update = result[:issue_updates].find { |item| item[:id] == grandparent.id }
    assert_not_nil parent_update, 'Expected direct parent issue in issue_updates'
    assert_not_nil grandparent_update, 'Expected grandparent issue in issue_updates'
    assert_equal 50, parent_update[:done_ratio]
    assert_equal 50, grandparent_update[:done_ratio]
    assert_equal parent.lock_version, parent_update[:lock_version]
    assert_equal grandparent.lock_version, grandparent_update[:lock_version]
    assert_operator parent_update[:lock_version], :>, initial_parent_lock_version
    assert_operator grandparent_update[:lock_version], :>, initial_grandparent_lock_version
  ensure
    Setting.issue_done_ratio = previous_issue_done_ratio
    Setting.parent_issue_done_ratio = previous_parent_done_ratio
  end

  def test_create_with_subtasks_under_existing_child_includes_parent_and_grandparent_in_issue_updates
    previous_issue_done_ratio = Setting.issue_done_ratio
    previous_parent_done_ratio = Setting.parent_issue_done_ratio
    Setting.issue_done_ratio = 'issue_field'
    Setting.parent_issue_done_ratio = 'derived'

    grandparent = build_issue(subject: 'Bulk grandparent')
    parent = build_issue(subject: 'Bulk existing child parent', parent_issue_id: grandparent.id)
    grandparent.reload
    parent.reload
    initial_grandparent_lock_version = grandparent.lock_version
    initial_parent_lock_version = parent.lock_version

    creator, = issue_creator
    result = creator.create_with_subtasks(
      parent_params: { parent_issue_id: parent.id },
      subtasks: [
        issue_params(subject: 'Bulk grandchild 1').merge(done_ratio: 100),
        issue_params(subject: 'Bulk grandchild 2').merge(done_ratio: 0)
      ],
      idempotency_key: 'bulk-existing-child-ancestors'
    )

    assert_equal true, result[:ok], result.inspect
    parent.reload
    grandparent.reload

    parent_update = result[:issue_updates].find { |item| item[:id] == parent.id }
    grandparent_update = result[:issue_updates].find { |item| item[:id] == grandparent.id }
    assert_not_nil parent_update, 'Expected direct parent issue in issue_updates'
    assert_not_nil grandparent_update, 'Expected grandparent issue in issue_updates'
    assert_equal 50, parent_update[:done_ratio]
    assert_equal 50, grandparent_update[:done_ratio]
    assert_equal parent.lock_version, parent_update[:lock_version]
    assert_equal grandparent.lock_version, grandparent_update[:lock_version]
    assert_operator parent_update[:lock_version], :>, initial_parent_lock_version
    assert_operator grandparent_update[:lock_version], :>, initial_grandparent_lock_version
  ensure
    Setting.issue_done_ratio = previous_issue_done_ratio
    Setting.parent_issue_done_ratio = previous_parent_done_ratio
  end

  def test_create_and_create_with_subtasks_exclude_non_visible_ancestors
    previous_visibility = @role.issues_visibility
    @role.update!(issues_visibility: 'default')
    @user.reload

    other_user = users(:users_001)
    grandparent = Issue.create!(
      project: @project,
      tracker: @project.trackers.first,
      author: other_user,
      status: IssueStatus.first,
      priority: IssuePriority.active.first,
      subject: 'Private hidden grandparent',
      is_private: true
    )
    parent = build_issue(subject: 'Visible child parent', parent_issue_id: grandparent.id)
    refute grandparent.visible?(@user), 'Expected private grandparent to be non-visible to @user'
    assert parent.visible?(@user), 'Expected direct parent to be visible to @user'

    creator, = issue_creator
    single_result = creator.create(params: issue_params(subject: 'Single grandchild under hidden grandparent', parent_issue_id: parent.id))
    assert_equal true, single_result[:ok], single_result.inspect
    assert_not_nil single_result[:issue_updates].find { |item| item[:id] == parent.id }
    assert_nil single_result[:issue_updates].find { |item| item[:id] == grandparent.id }
    refute_includes single_result[:evicted_issue_ids], grandparent.id

    bulk_result = creator.create_with_subtasks(
      parent_params: { parent_issue_id: parent.id },
      subtasks: [issue_params(subject: 'Bulk grandchild under hidden grandparent')],
      idempotency_key: 'bulk-hidden-grandparent'
    )
    assert_equal true, bulk_result[:ok], bulk_result.inspect
    assert_not_nil bulk_result[:issue_updates].find { |item| item[:id] == parent.id }
    assert_nil bulk_result[:issue_updates].find { |item| item[:id] == grandparent.id }
    refute_includes bulk_result[:evicted_issue_ids], grandparent.id
  ensure
    @role.update!(issues_visibility: previous_visibility) if previous_visibility
  end

  def test_single_create_returns_persisted_lock_version_for_immediate_update_and_delete
    previous_user = User.current
    User.current = User.anonymous

    creator, = issue_creator
    created = creator.create(params: issue_params(subject: 'single lock version check'))
    assert_equal true, created[:ok], created.inspect

    persisted = Issue.find(created.dig(:issue, :id))
    assert_equal persisted.lock_version, created.dig(:issue, :lock_version)
    assert_equal persisted.lock_version, created[:created_issues].first[:lock_version]

    updater = RedmineKanban::IssueUpdater.new(project: @project, user: @user)
    conflict = updater.update(issue_id: persisted.id, params: { subject: 'stale overwrite', lock_version: persisted.lock_version + 99 })
    assert_equal false, conflict[:ok]
    assert_equal :conflict, conflict[:http_status]

    updated = updater.update(issue_id: persisted.id, params: { subject: 'updated immediately', lock_version: created.dig(:issue, :lock_version) })
    assert_equal true, updated[:ok], updated.inspect

    second = creator.create(params: issue_params(subject: 'single delete lock version check'))
    assert_equal true, second[:ok], second.inspect
    second_issue = Issue.find(second.dig(:issue, :id))
    assert_equal second_issue.lock_version, second.dig(:issue, :lock_version)

    destroyed = RedmineKanban::IssueDestroyer.new(project: @project, issue: second_issue, user: @user)
      .destroy(lock_version: second.dig(:issue, :lock_version))
    assert_equal true, destroyed[:ok], destroyed.inspect
  ensure
    User.current = previous_user
  end

  def test_bulk_create_returns_persisted_lock_version_for_parent_and_subtasks
    creator, = issue_creator
    result = creator.create_with_subtasks(
      parent_params: issue_params(subject: 'bulk lock parent'),
      subtasks: [
        issue_params(subject: 'bulk lock child 1'),
        issue_params(subject: 'bulk lock child 2')
      ],
      idempotency_key: 'bulk-lock-version-new-parent'
    )
    assert_equal true, result[:ok]

    parent_record = Issue.find(result.dig(:issue, :id))
    assert_equal parent_record.lock_version, result.dig(:issue, :lock_version)
    created_by_id = result[:created_issues].index_by { |entry| entry[:id] }
    assert_equal parent_record.lock_version, created_by_id[parent_record.id][:lock_version]

    result[:subtasks].each do |subtask_dto|
      subtask_record = Issue.find(subtask_dto[:id])
      assert_equal subtask_record.lock_version, subtask_dto[:lock_version]
      assert_equal subtask_record.lock_version, created_by_id[subtask_record.id][:lock_version]
    end

    updater = RedmineKanban::IssueUpdater.new(project: @project, user: @user)
    parent_update = updater.update(
      issue_id: parent_record.id,
      params: { subject: 'bulk lock parent updated', lock_version: result.dig(:issue, :lock_version) }
    )
    assert_equal true, parent_update[:ok]

    first_subtask = result[:subtasks].first
    subtask_update = updater.update(
      issue_id: first_subtask[:id],
      params: { subject: 'bulk lock child updated', lock_version: first_subtask[:lock_version] }
    )
    assert_equal true, subtask_update[:ok]
  end

  def test_bulk_create_under_existing_parent_returns_reloaded_parent_lock_version
    parent = build_issue(subject: 'existing lock parent')
    creator, = issue_creator
    result = creator.create_with_subtasks(
      parent_params: { parent_issue_id: parent.id },
      subtasks: [issue_params(subject: 'existing lock child')],
      idempotency_key: 'bulk-lock-version-existing-parent'
    )
    assert_equal true, result[:ok]
    assert_equal parent.reload.lock_version, result.dig(:issue, :lock_version)
  end

  private

  def build_create_workflow_probe
    # These records are isolated to the test transaction; existing workflows remain intact.
    allowed_status = IssueStatus.create!(name: 'Kanban create allowed', is_closed: false)
    denied_status = IssueStatus.create!(name: 'Kanban create denied', is_closed: false)
    tracker = Tracker.create!(name: 'Kanban create workflow', default_status: allowed_status)
    @project.trackers << tracker
    role = Role.create!(name: 'Kanban create workflow', permissions: [:view_issues, :add_issues, :manage_subtasks])
    Member.find_by!(project_id: @project.id, user_id: @user.id).roles << role
    WorkflowTransition.create!(tracker: tracker, role: role, old_status_id: 0, new_status: allowed_status)
    @user.reload

    probe = Issue.new(project: @project, tracker: tracker, author: @user, subject: 'Create workflow probe')
    allowed_status_ids = probe.new_statuses_allowed_to(@user).map(&:id)
    assert_includes allowed_status_ids, allowed_status.id
    refute_includes allowed_status_ids, denied_status.id
    probe.send(:safe_attributes=, { 'status_id' => denied_status.id }, @user)
    assert_equal allowed_status.id, probe.status_id
    [probe, denied_status]
  end

  def issue_creator(issue_filter: nil)
    context = RedmineKanban::BoardContext.new(project: @project, user: @user, issue_filter: issue_filter)
    creator = RedmineKanban::IssueCreator.new(project: @project, user: @user, board_context: context)
    builder = CountingMutationResultBuilder.new(board_context: creator.instance_variable_get(:@board_context))
    creator.stubs(:mutation_result_builder).returns(builder)
    [creator, builder]
  end

  def issue_params(subject:, tracker_id: nil, status_id: nil, priority_id: nil, parent_issue_id: nil)
    params = {
      subject: subject,
      tracker_id: tracker_id || @project.trackers.first.id,
      status_id: status_id || IssueStatus.first.id,
      priority_id: priority_id || IssuePriority.active.first.id
    }
    params[:parent_issue_id] = parent_issue_id unless parent_issue_id.nil?
    params
  end

  def build_issue(subject:, parent_issue_id: nil)
    Issue.new(
      project: @project,
      tracker: @project.trackers.first,
      author: @user,
      status: IssueStatus.first,
      priority: IssuePriority.active.first,
      subject: subject,
      parent_issue_id: parent_issue_id
    ).tap(&:save!)
  end

  def enable_kanban_module!
    EnabledModule.find_or_create_by!(project_id: @project.id, name: 'redmine_kanban')
  end

  def grant_permissions!
    @role.add_permission!(:view_redmine_kanban) unless @role.permissions.include?(:view_redmine_kanban)
    @role.add_permission!(:manage_redmine_kanban) unless @role.permissions.include?(:manage_redmine_kanban)
    @role.add_permission!(:add_issues) unless @role.permissions.include?(:add_issues)
    @role.add_permission!(:edit_issues) unless @role.permissions.include?(:edit_issues)
    @role.add_permission!(:delete_issues) unless @role.permissions.include?(:delete_issues)
    @role.add_permission!(:manage_subtasks) unless @role.permissions.include?(:manage_subtasks)
  end

  def ensure_member!
    member = Member.find_by(project_id: @project.id, user_id: @user.id) || Member.create!(project: @project, user: @user, role_ids: [@role.id])
    MemberRole.create!(member_id: member.id, role_id: @role.id) unless member.roles.include?(@role)
  end
end
