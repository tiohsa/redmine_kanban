require File.expand_path('../../../../test/test_helper', File.expand_path(__dir__))

class RedmineKanbanTimetableApiControllerTest < ActionController::TestCase
  tests RedmineKanban::ApiController

  fixtures :projects, :users, :roles, :members, :member_roles, :enabled_modules, :issues, :issue_statuses, :trackers,
           :projects_trackers, :enumerations

  def setup
    @project = projects(:projects_001)
    @user = users(:users_002)
    @admin = users(:users_001)
    @other_user = users(:users_003)
    @role = Role.create!(
      name: 'Timetable Kanban Full',
      permissions: [:view_redmine_kanban, :view_issues, :log_time]
    )
    enable_module!(@project, 'redmine_kanban')
    enable_module!(@project, 'issue_tracking')
    enable_module!(@project, 'time_tracking')
    Member.where(project_id: @project.id, user_id: @user.id).destroy_all
    Member.create!(project: @project, user: @user, role_ids: [@role.id])
    @user.reload
    @request.session[:user_id] = @user.id
  end

  def test_timetable_activities_returns_activities_sorted_by_position
    later_activity = TimeEntryActivity.create!(name: 'Timetable Later', is_default: false, active: true)
    earlier_activity = TimeEntryActivity.create!(name: 'Timetable Earlier', is_default: false, active: true)
    later_activity.update_column(:position, 999)
    earlier_activity.update_column(:position, 1)

    get :timetable_activities, params: { project_id: @project.identifier }

    assert_response :success
    json = JSON.parse(@response.body)
    assert_equal true, json['ok']
    returned_ids = json['activities'].map { |activity| activity['id'] }
    assert_operator returned_ids.index(earlier_activity.id), :<, returned_ids.index(later_activity.id)
    json['activities'].each do |activity|
      assert_kind_of Integer, activity['id']
      assert_kind_of String, activity['name']
      assert_includes [true, false], activity['is_default']
    end
  end

  def test_timetable_activities_returns_403_without_view_redmine_kanban
    private_project = build_private_project(identifier: 'timetable-act-denied', modules: %w[redmine_kanban time_tracking])
    grant_role_on!(private_project, @user, [:view_issues, :log_time])

    get :timetable_activities, params: { project_id: private_project.identifier }

    assert_response :forbidden
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
  end

  def test_timetable_intake_issue_returns_200_for_valid_open_issue
    issue = build_issue(project: @project, subject: 'Open intake')

    get :timetable_intake_issue, params: { project_id: @project.identifier, id: issue.id }

    assert_response :success
    json = JSON.parse(@response.body)
    assert_equal true, json['ok']
    assert_equal(
      {
        'id' => issue.id,
        'subject' => 'Open intake',
        'project_id' => @project.id,
        'project_name' => @project.name,
        'status_id' => issue.status_id,
        'is_closed' => false,
        'time_tracking_enabled' => true,
        'can_log_time' => true
      },
      json['issue']
    )
  end

  def test_timetable_intake_issue_reports_closed_status
    closed_status = IssueStatus.where(is_closed: true).first || IssueStatus.create!(name: 'Timetable Closed', is_closed: true)
    issue = build_issue(project: @project, subject: 'Closed intake', status: closed_status)

    get :timetable_intake_issue, params: { project_id: @project.identifier, id: issue.id }

    assert_response :success
    json = JSON.parse(@response.body)
    assert_equal true, json['ok']
    assert_equal true, json.dig('issue', 'is_closed')
    assert_equal true, json.dig('issue', 'time_tracking_enabled')
    assert_equal true, json.dig('issue', 'can_log_time')
  end

  def test_timetable_intake_issue_reports_time_tracking_disabled
    target_project = build_private_project(identifier: 'timetable-no-tt', modules: %w[redmine_kanban issue_tracking])
    grant_role_on!(target_project, @user, [:view_redmine_kanban, :view_issues, :log_time])
    issue = build_issue(project: target_project, subject: 'No time tracking')

    get :timetable_intake_issue, params: { project_id: target_project.identifier, id: issue.id }

    assert_response :success
    json = JSON.parse(@response.body)
    assert_equal true, json['ok']
    assert_equal false, json.dig('issue', 'time_tracking_enabled')
    assert_equal false, json.dig('issue', 'can_log_time')
  end

  def test_timetable_intake_issue_reports_log_time_forbidden
    target_project = build_private_project(identifier: 'timetable-no-log', modules: %w[redmine_kanban issue_tracking time_tracking])
    grant_role_on!(target_project, @user, [:view_redmine_kanban, :view_issues])
    issue = build_issue(project: target_project, subject: 'No log time')

    get :timetable_intake_issue, params: { project_id: target_project.identifier, id: issue.id }

    assert_response :success
    json = JSON.parse(@response.body)
    assert_equal true, json['ok']
    assert_equal true, json.dig('issue', 'time_tracking_enabled')
    assert_equal false, json.dig('issue', 'can_log_time')
  end

  def test_timetable_intake_issue_returns_404_for_missing_issue
    missing_id = Issue.maximum(:id).to_i + 1000

    get :timetable_intake_issue, params: { project_id: @project.identifier, id: missing_id }

    assert_response :not_found
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
    assert_equal 'ISSUE_NOT_FOUND', json.dig('error', 'code')
  end

  def test_timetable_intake_issue_returns_404_for_non_positive_and_invalid_ids
    ['0', '-5', 'abc'].each do |bad_id|
      get :timetable_intake_issue, params: { project_id: @project.identifier, id: bad_id }

      assert_response :not_found
      json = JSON.parse(@response.body)
      assert_equal false, json['ok']
      assert_equal 'ISSUE_NOT_FOUND', json.dig('error', 'code')
    end
  end

  def test_timetable_intake_issue_returns_404_for_invisible_private_issue
    hidden_project = build_private_project(identifier: 'timetable-hidden', modules: %w[issue_tracking time_tracking])
    hidden_issue = build_issue(project: hidden_project, subject: 'Secret issue', author: @admin)

    get :timetable_intake_issue, params: { project_id: @project.identifier, id: hidden_issue.id }

    assert_response :not_found
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
    assert_equal 'ISSUE_NOT_FOUND', json.dig('error', 'code')
  end

  def test_timetable_intake_issue_returns_403_without_view_redmine_kanban
    private_project = build_private_project(identifier: 'timetable-intake-denied', modules: %w[redmine_kanban issue_tracking time_tracking])
    grant_role_on!(private_project, @user, [:view_issues, :log_time])
    issue = build_issue(project: private_project, subject: 'Denied board issue')

    get :timetable_intake_issue, params: { project_id: private_project.identifier, id: issue.id }

    assert_response :forbidden
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
  end

  def test_timetable_create_time_entry_with_wrapper_and_explicit_fields
    issue = build_issue(project: @project, subject: 'Wrapped entry')
    activity = @project.activities.first || TimeEntryActivity.create!(name: 'Dev', active: true)

    assert_difference 'TimeEntry.count', 1 do
      post :timetable_create_time_entry, params: {
        project_id: @project.identifier,
        time_entry: {
          issue_id: issue.id,
          hours: 1.5,
          activity_id: activity.id,
          spent_on: '2026-04-10',
          comments: 'Focused work',
          user_id: @other_user.id
        }
      }
    end

    assert_response :created
    json = JSON.parse(@response.body)
    assert_equal true, json['ok']
    created = TimeEntry.find(json.dig('time_entry', 'id'))
    assert_equal @user.id, created.user_id
    assert_equal issue.id, json.dig('time_entry', 'issue_id')
    assert_equal @project.id, json.dig('time_entry', 'project_id')
    assert_in_delta 1.5, json.dig('time_entry', 'hours'), 0.0001
    assert_equal activity.id, json.dig('time_entry', 'activity_id')
    assert_equal '2026-04-10', json.dig('time_entry', 'spent_on')
    assert_equal 'Focused work', json.dig('time_entry', 'comments')
  end

  def test_timetable_create_time_entry_with_top_level_payload_and_defaults
    issue = build_issue(project: @project, subject: 'Top level entry')
    expected_activity = @project.activities.detect(&:is_default?) || TimeEntryActivity.default(@project)

    assert_difference 'TimeEntry.count', 1 do
      post :timetable_create_time_entry, params: {
        project_id: @project.identifier,
        issue_id: issue.id,
        hours: 0.25,
        user_id: @other_user.id
      }
    end

    assert_response :created
    json = JSON.parse(@response.body)
    assert_equal true, json['ok']
    created = TimeEntry.find(json.dig('time_entry', 'id'))
    assert_equal @user.id, created.user_id
    assert_equal @user.today.iso8601, json.dig('time_entry', 'spent_on')
    assert_equal expected_activity.id, json.dig('time_entry', 'activity_id')
  end

  def test_timetable_create_time_entry_returns_403_without_view_redmine_kanban
    private_project = build_private_project(identifier: 'timetable-create-no-view', modules: %w[redmine_kanban issue_tracking time_tracking])
    grant_role_on!(private_project, @user, [:view_issues, :log_time])
    issue = build_issue(project: private_project, subject: 'No board view')

    assert_no_difference 'TimeEntry.count' do
      post :timetable_create_time_entry, params: {
        project_id: private_project.identifier,
        time_entry: { issue_id: issue.id, hours: 1.0 }
      }
    end

    assert_response :forbidden
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
  end

  def test_timetable_create_time_entry_returns_403_when_time_tracking_disabled
    target_project = build_private_project(identifier: 'timetable-create-no-tt', modules: %w[redmine_kanban issue_tracking])
    grant_role_on!(target_project, @user, [:view_redmine_kanban, :view_issues, :log_time])
    issue = build_issue(project: target_project, subject: 'TT disabled')

    assert_no_difference 'TimeEntry.count' do
      post :timetable_create_time_entry, params: {
        project_id: target_project.identifier,
        time_entry: { issue_id: issue.id, hours: 1.0 }
      }
    end

    assert_response :forbidden
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
    assert_equal 'TIME_TRACKING_FORBIDDEN', json.dig('error', 'code')
  end

  def test_timetable_create_time_entry_returns_403_without_log_time_permission
    target_project = build_private_project(identifier: 'timetable-create-no-log', modules: %w[redmine_kanban issue_tracking time_tracking])
    grant_role_on!(target_project, @user, [:view_redmine_kanban, :view_issues])
    issue = build_issue(project: target_project, subject: 'No log permission')

    assert_no_difference 'TimeEntry.count' do
      post :timetable_create_time_entry, params: {
        project_id: target_project.identifier,
        time_entry: { issue_id: issue.id, hours: 1.0 }
      }
    end

    assert_response :forbidden
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
    assert_equal 'TIME_TRACKING_FORBIDDEN', json.dig('error', 'code')
  end

  def test_timetable_create_time_entry_returns_404_for_missing_or_invisible_issue
    missing_id = Issue.maximum(:id).to_i + 1000
    hidden_project = build_private_project(identifier: 'timetable-create-hidden', modules: %w[issue_tracking time_tracking])
    hidden_issue = build_issue(project: hidden_project, subject: 'Hidden entry target', author: @admin)

    [missing_id, hidden_issue.id].each do |target_id|
      assert_no_difference 'TimeEntry.count' do
        post :timetable_create_time_entry, params: {
          project_id: @project.identifier,
          time_entry: { issue_id: target_id, hours: 1.0 }
        }
      end

      assert_response :not_found
      json = JSON.parse(@response.body)
      assert_equal false, json['ok']
      assert_equal 'ISSUE_NOT_FOUND', json.dig('error', 'code')
    end
  end

  def test_timetable_create_time_entry_returns_422_for_invalid_hours
    issue = build_issue(project: @project, subject: 'Invalid hours')

    [0, -1.5, 'abc'].each do |bad_hours|
      assert_no_difference 'TimeEntry.count' do
        post :timetable_create_time_entry, params: {
          project_id: @project.identifier,
          time_entry: { issue_id: issue.id, hours: bad_hours }
        }
      end

      assert_response :unprocessable_entity
      json = JSON.parse(@response.body)
      assert_equal false, json['ok']
      assert_kind_of String, json['message']
      assert_kind_of Array, json.dig('field_errors', 'hours')
    end
  end

  def test_timetable_create_time_entry_returns_422_for_invalid_spent_on
    issue = build_issue(project: @project, subject: 'Invalid spent_on')

    assert_no_difference 'TimeEntry.count' do
      post :timetable_create_time_entry, params: {
        project_id: @project.identifier,
        time_entry: { issue_id: issue.id, hours: 1.0, spent_on: '2026-02-30' }
      }
    end

    assert_response :unprocessable_entity
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
    assert_kind_of String, json['message']
    assert_kind_of Array, json.dig('field_errors', 'spent_on')
  end

  def test_timetable_create_time_entry_returns_422_for_invalid_activity_id
    issue = build_issue(project: @project, subject: 'Invalid activity')
    inactive = TimeEntryActivity.create!(name: 'Inactive Timetable Activity', active: false)

    assert_no_difference 'TimeEntry.count' do
      post :timetable_create_time_entry, params: {
        project_id: @project.identifier,
        time_entry: { issue_id: issue.id, hours: 1.0, activity_id: inactive.id }
      }
    end

    assert_response :unprocessable_entity
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
    assert_kind_of String, json['message']
    assert_kind_of Array, json.dig('field_errors', 'activity_id')
    refute_equal 'DEFAULT_ACTIVITY_REQUIRED', json.dig('error', 'code')
  end

  def test_timetable_create_time_entry_returns_422_for_default_activity_required
    issue = build_issue(project: @project, subject: 'Missing default activity')
    TimeEntryActivity.create!(name: 'Timetable Activity A', active: true, is_default: false)
    TimeEntryActivity.create!(name: 'Timetable Activity B', active: true, is_default: false)
    TimeEntryActivity.update_all(is_default: false)

    assert_no_difference 'TimeEntry.count' do
      post :timetable_create_time_entry, params: {
        project_id: @project.identifier,
        time_entry: { issue_id: issue.id, hours: 1.0 }
      }
    end

    assert_response :unprocessable_entity
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
    assert_equal 'DEFAULT_ACTIVITY_REQUIRED', json.dig('error', 'code')
    assert_equal [I18n.t('redmine_kanban.error_default_activity_required')], json.dig('field_errors', 'activity_id')
  end

  def test_timetable_create_time_entry_returns_422_for_required_custom_field
    issue = build_issue(project: @project, subject: 'Required custom field')
    TimeEntryCustomField.create!(name: 'Timetable Required CF', field_format: 'string', is_required: true)

    assert_no_difference 'TimeEntry.count' do
      post :timetable_create_time_entry, params: {
        project_id: @project.identifier,
        time_entry: { issue_id: issue.id, hours: 1.0 }
      }
    end

    assert_response :unprocessable_entity
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
    assert_kind_of String, json['message']
    assert_kind_of Hash, json['field_errors']
    refute_empty json['field_errors']
  end

  def test_create_issue_persists_required_custom_field_values
    @role.add_permission!(:manage_redmine_kanban)
    @role.add_permission!(:add_issues)
    @user.reload
    tracker = @project.trackers.first || Tracker.first
    cf = IssueCustomField.create!(
      name: 'Heavy Interrupt Required CF',
      field_format: 'string',
      is_required: true,
      is_for_all: true,
      tracker_ids: [tracker.id]
    )

    assert_difference 'Issue.count', 1 do
      post :create, params: {
        project_id: @project.identifier,
        issue: {
          subject: 'Heavy interrupt with CF',
          tracker_id: tracker.id,
          status_id: IssueStatus.first.id,
          priority_id: IssuePriority.active.first.id,
          custom_field_values: { cf.id.to_s => 'P1-outage' }
        }
      }
    end

    assert_response :success
    json = JSON.parse(@response.body)
    assert_equal true, json['ok']
    created = Issue.find(json.dig('issue', 'id'))
    assert_equal 'P1-outage', created.custom_field_value(cf)
  end

  def test_create_issue_returns_422_when_required_custom_field_missing
    @role.add_permission!(:manage_redmine_kanban)
    @role.add_permission!(:add_issues)
    @user.reload
    tracker = @project.trackers.first || Tracker.first
    IssueCustomField.create!(
      name: 'Heavy Interrupt Missing CF',
      field_format: 'string',
      is_required: true,
      is_for_all: true,
      tracker_ids: [tracker.id]
    )

    assert_no_difference 'Issue.count' do
      post :create, params: {
        project_id: @project.identifier,
        issue: {
          subject: 'Heavy interrupt missing CF',
          tracker_id: tracker.id,
          status_id: IssueStatus.first.id,
          priority_id: IssuePriority.active.first.id
        }
      }
    end

    assert_response :unprocessable_entity
    json = JSON.parse(@response.body)
    assert_equal false, json['ok']
    assert_kind_of String, json['message']
    assert_kind_of Hash, json['field_errors']
    refute_empty json['field_errors']
  end

  private

  def enable_module!(project, name)
    EnabledModule.find_or_create_by!(project_id: project.id, name: name)
    project.reload
  end

  def build_private_project(identifier:, modules:)
    project = Project.create!(name: identifier, identifier: identifier, is_public: false)
    tracker = Tracker.first
    project.trackers << tracker if tracker && !project.trackers.include?(tracker)
    project.enabled_module_names = modules
    project.reload
  end

  def grant_role_on!(project, user, permissions)
    role = Role.create!(name: "Role #{project.identifier} #{permissions.join('-')}", permissions: permissions)
    Member.create!(project: project, user: user, role_ids: [role.id])
    user.reload
    role
  end

  def build_issue(project:, subject:, status: nil, author: @user)
    tracker = project.trackers.first || Tracker.first
    status ||= IssueStatus.first
    priority = IssuePriority.active.first
    issue = Issue.new(
      project: project,
      tracker: tracker,
      author: author,
      status: status,
      subject: subject,
      priority: priority
    )
    issue.save!
    Issue.find(issue.id)
  end
end
