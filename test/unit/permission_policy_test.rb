require 'minitest/autorun'
require_relative '../../lib/redmine_kanban/permission_policy'

class RedmineKanbanPermissionPolicyTest < Minitest::Test
  def setup
    @project = Object.new
  end

  def test_move_requires_manage_kanban_and_edit_issues
    assert_policy_allows(:can_move_issue?, :manage_redmine_kanban, :edit_issues)
  end

  def test_move_checks_manage_permission_on_board_and_edit_permission_on_issue_project
    board_project = Object.new
    issue_project = Object.new
    user = Object.new
    user.define_singleton_method(:allowed_to?) do |permission, project|
      ([:view_redmine_kanban, :manage_redmine_kanban].include?(permission) && project.equal?(board_project)) ||
        (permission == :edit_issues && project.equal?(issue_project))
    end

    policy = RedmineKanban::PermissionPolicy.new(user: user)

    assert policy.can_move_issue?(issue_project, board_project)
    refute policy.can_move_issue?(board_project, issue_project)
  end

  def test_create_requires_manage_kanban_and_add_issues
    assert_policy_allows(:can_create_issue?, :manage_redmine_kanban, :add_issues)
  end

  def test_update_requires_manage_kanban_and_edit_issues
    assert_policy_allows(:can_update_issue?, :manage_redmine_kanban, :edit_issues)
  end

  def test_update_uses_board_manage_permission_and_issue_edit_permission
    board_project = Object.new
    issue_project = Object.new
    user = user_with_permissions(
      [:view_redmine_kanban, board_project],
      [:manage_redmine_kanban, board_project],
      [:edit_issues, issue_project]
    )

    policy = RedmineKanban::PermissionPolicy.new(user: user)

    assert policy.can_update_issue?(issue_project, board_project)
    refute policy.can_update_issue?(issue_project, issue_project)
  end

  def test_delete_requires_manage_kanban_and_delete_issues
    assert_policy_allows(:can_delete_issue?, :manage_redmine_kanban, :delete_issues)
  end

  def test_delete_uses_board_manage_permission_and_issue_delete_permission
    board_project = Object.new
    issue_project = Object.new
    user = user_with_permissions(
      [:view_redmine_kanban, board_project],
      [:manage_redmine_kanban, board_project],
      [:delete_issues, issue_project]
    )

    policy = RedmineKanban::PermissionPolicy.new(user: user)

    assert policy.can_delete_issue?(issue_project, board_project)
    refute policy.can_delete_issue?(issue_project, issue_project)
  end

  def test_log_time_follows_redmine_log_time_permission
    assert RedmineKanban::PermissionPolicy.new(user: fake_user(:log_time)).can_log_time?(@project)
    refute RedmineKanban::PermissionPolicy.new(user: fake_user(:edit_issues)).can_log_time?(@project)
  end

  def test_tracker_editable_and_deletable_pass_policy_user_when_uncached
    authorized_user = fake_user(:view_redmine_kanban, :manage_redmine_kanban, :edit_issues, :delete_issues)
    denied_user = fake_user(:view_redmine_kanban, :manage_redmine_kanban, :edit_issues, :delete_issues)
    issue = fake_issue(project: @project, editable_for: authorized_user, deletable_for: authorized_user)

    authorized_policy = RedmineKanban::PermissionPolicy.new(user: authorized_user)
    denied_policy = RedmineKanban::PermissionPolicy.new(user: denied_user)

    assert authorized_policy.can_update_issue?(issue, @project)
    assert authorized_policy.can_move_issue?(issue, @project)
    assert authorized_policy.can_delete_issue?(issue, @project)
    refute denied_policy.can_update_issue?(issue, @project)
    refute denied_policy.can_move_issue?(issue, @project)
    refute denied_policy.can_delete_issue?(issue, @project)
  end

  def test_tracker_editable_and_deletable_pass_policy_user_when_cached
    authorized_user = fake_user(:view_redmine_kanban, :manage_redmine_kanban, :edit_issues, :delete_issues)
    denied_user = fake_user(:view_redmine_kanban, :manage_redmine_kanban, :edit_issues, :delete_issues)
    issue = fake_issue(
      project: @project,
      project_id: 1,
      tracker_id: 2,
      author_id: 3,
      editable_for: authorized_user,
      deletable_for: authorized_user
    )

    authorized_policy = RedmineKanban::PermissionPolicy.new(user: authorized_user)
    denied_policy = RedmineKanban::PermissionPolicy.new(user: denied_user)

    assert authorized_policy.can_update_issue?(issue, @project)
    assert authorized_policy.can_move_issue?(issue, @project)
    assert authorized_policy.can_delete_issue?(issue, @project)
    refute denied_policy.can_update_issue?(issue, @project)
    refute denied_policy.can_move_issue?(issue, @project)
    refute denied_policy.can_delete_issue?(issue, @project)
  end

  private

  def fake_issue(project:, editable_for:, deletable_for:, project_id: nil, tracker_id: nil, author_id: nil)
    Object.new.tap do |issue|
      issue.define_singleton_method(:project) { project }
      unless project_id.nil?
        issue.define_singleton_method(:project_id) { project_id }
        issue.define_singleton_method(:tracker_id) { tracker_id }
        issue.define_singleton_method(:author_id) { author_id }
      end
      issue.define_singleton_method(:editable?) { |user| user.equal?(editable_for) }
      issue.define_singleton_method(:deletable?) { |user| user.equal?(deletable_for) }
    end
  end

  def assert_policy_allows(method_name, first_permission, second_permission)
    assert policy_with(:view_redmine_kanban, first_permission, second_permission).public_send(method_name, @project)
    refute policy_with(:view_redmine_kanban, first_permission).public_send(method_name, @project)
    refute policy_with(:view_redmine_kanban, second_permission).public_send(method_name, @project)
    refute policy_with(first_permission, second_permission).public_send(method_name, @project)
    refute policy_with.public_send(method_name, @project)
  end

  def policy_with(*permissions)
    RedmineKanban::PermissionPolicy.new(user: fake_user(*permissions))
  end

  def fake_user(*permissions)
    Object.new.tap do |user|
      user.define_singleton_method(:allowed_to?) do |permission, project|
        project && permissions.include?(permission)
      end
    end
  end

  def user_with_permissions(*permission_projects)
    Object.new.tap do |user|
      user.define_singleton_method(:allowed_to?) do |permission, project|
        permission_projects.include?([permission, project])
      end
    end
  end
end
