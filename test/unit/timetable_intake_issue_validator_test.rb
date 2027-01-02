require 'minitest/autorun'
require_relative '../../lib/redmine_kanban/timetable_intake_issue_validator'

class RedmineKanbanTimetableIntakeIssueValidatorTest < Minitest::Test
  FakeProject = Struct.new(:id, :name, :time_tracking_enabled) do
    def module_enabled?(mod)
      mod == :time_tracking && time_tracking_enabled
    end
  end

  FakeIssue = Struct.new(:id, :subject, :project, :status_id, :closed) do
    def project_id
      project.id
    end

    def closed?
      closed
    end
  end

  def test_validate_returns_issue_payload_when_visible_and_loggable
    user = fake_user(:log_time)
    project = FakeProject.new(7, 'Alpha', true)
    issue = FakeIssue.new(42, 'Intake box', project, 1, false)
    captured = {}

    result = with_stubs(issue_scope: fake_issue_scope(issue, captured)) do
      RedmineKanban::TimetableIntakeIssueValidator.new(user: user).validate(issue_id: '42')
    end

    assert_equal(
      {
        ok: true,
        issue: {
          id: 42,
          subject: 'Intake box',
          project_id: 7,
          project_name: 'Alpha',
          status_id: 1,
          is_closed: false,
          time_tracking_enabled: true,
          can_log_time: true
        }
      },
      result
    )
    assert_equal [user, [:project, :status], 42], [captured[:user], captured[:includes], captured[:id]]
  end

  def test_validate_accepts_positive_integer_issue_id
    project = FakeProject.new(7, 'Alpha', true)
    issue = FakeIssue.new(12, 'Integer ID', project, 2, false)

    result = with_stubs(issue_scope: fake_issue_scope(issue)) do
      RedmineKanban::TimetableIntakeIssueValidator.new(
        user: fake_user(:log_time),
        permission_policy: fake_policy(true)
      ).validate(issue_id: 12)
    end

    assert_equal true, result[:ok]
    assert_equal 12, result.dig(:issue, :id)
  end

  def test_validate_returns_not_found_for_invalid_issue_ids
    invalid_ids = [nil, 0, -3, '', '0', '-1', '12a', ' 12 ', "12\n", '1.5', 12.5, true]
    queried = false
    issue_class = fake_issue_class_on_call { queried = true }

    with_stubs(issue_class: issue_class) do
      validator = RedmineKanban::TimetableIntakeIssueValidator.new(user: fake_user(:log_time))

      invalid_ids.each do |invalid_id|
        result = validator.validate(issue_id: invalid_id)
        assert_not_found(result, "Expected 404 for #{invalid_id.inspect}")
      end
    end

    assert_equal false, queried
  end

  def test_validate_returns_not_found_when_issue_missing_or_invisible
    result = with_stubs(issue_scope: fake_issue_scope(nil)) do
      RedmineKanban::TimetableIntakeIssueValidator.new(user: fake_user(:log_time)).validate(issue_id: '999')
    end

    assert_not_found(result)
  end

  def test_validate_reports_closed_issue_flag
    project = FakeProject.new(7, 'Alpha', true)
    issue = FakeIssue.new(42, 'Closed intake', project, 5, true)

    result = with_stubs(issue_scope: fake_issue_scope(issue)) do
      RedmineKanban::TimetableIntakeIssueValidator.new(
        user: fake_user(:log_time),
        permission_policy: fake_policy(true)
      ).validate(issue_id: 42)
    end

    assert_equal true, result[:ok]
    assert_same true, result.dig(:issue, :is_closed)
  end

  def test_validate_reports_time_tracking_disabled_and_can_log_time_false
    project = FakeProject.new(7, 'Alpha', false)
    issue = FakeIssue.new(42, 'No time tracking', project, 1, false)

    result = with_stubs(issue_scope: fake_issue_scope(issue)) do
      RedmineKanban::TimetableIntakeIssueValidator.new(
        user: fake_user(:log_time),
        permission_policy: fake_policy(true)
      ).validate(issue_id: 42)
    end

    assert_equal true, result[:ok]
    assert_same false, result.dig(:issue, :time_tracking_enabled)
    assert_same false, result.dig(:issue, :can_log_time)
  end

  def test_validate_reports_can_log_time_false_when_permission_denied
    project = FakeProject.new(7, 'Alpha', true)
    issue = FakeIssue.new(42, 'No permission', project, 1, false)

    result = with_stubs(issue_scope: fake_issue_scope(issue)) do
      RedmineKanban::TimetableIntakeIssueValidator.new(
        user: fake_user,
        permission_policy: fake_policy(false)
      ).validate(issue_id: 42)
    end

    assert_equal true, result[:ok]
    assert_same true, result.dig(:issue, :time_tracking_enabled)
    assert_same false, result.dig(:issue, :can_log_time)
  end

  def test_validate_uses_default_permission_policy_when_omitted
    project = FakeProject.new(7, 'Alpha', true)
    issue = FakeIssue.new(42, 'Denied via default policy', project, 1, false)

    result = with_stubs(issue_scope: fake_issue_scope(issue)) do
      RedmineKanban::TimetableIntakeIssueValidator.new(user: fake_user).validate(issue_id: 42)
    end

    assert_equal true, result[:ok]
    assert_same true, result.dig(:issue, :time_tracking_enabled)
    assert_same false, result.dig(:issue, :can_log_time)
  end

  private

  def assert_not_found(result, message = nil)
    assert_equal false, result[:ok], message
    assert_equal :not_found, result[:http_status], message
    assert_equal 'ISSUE_NOT_FOUND', result.dig(:error, :code), message
    assert_equal 'tr:redmine_kanban.error_issue_not_found', result[:message], message
  end

  def fake_user(*permissions)
    Object.new.tap do |user|
      user.define_singleton_method(:allowed_to?) do |permission, project|
        project && permissions.include?(permission)
      end
    end
  end

  def fake_policy(allowed)
    Object.new.tap do |policy|
      policy.define_singleton_method(:can_log_time?) { |_project| allowed }
    end
  end

  def fake_issue_scope(issue, captured = {})
    Object.new.tap do |issue_class|
      issue_class.define_singleton_method(:visible) do |user|
        captured[:user] = user
        scope = Object.new
        scope.define_singleton_method(:includes) do |*associations|
          captured[:includes] = associations
          finder = Object.new
          finder.define_singleton_method(:find_by) do |id:|
            captured[:id] = id
            issue
          end
          finder
        end
        scope
      end
    end
  end

  def fake_issue_class_on_call(&block)
    Object.new.tap do |issue_class|
      issue_class.define_singleton_method(:visible) do |_user|
        block.call
      end
    end
  end

  def with_stubs(issue_scope: nil, issue_class: nil)
    i18n_stub = Object.new
    i18n_stub.define_singleton_method(:t) { |key| "tr:#{key}" }
    constants = { I18n: i18n_stub, Issue: issue_class || issue_scope }
    previous = {}

    constants.each do |name, value|
      previous[name] = Object.const_defined?(name) ? Object.const_get(name) : :__undefined__
      Object.send(:remove_const, name) if previous[name] != :__undefined__
      Object.const_set(name, value)
    end

    yield
  ensure
    previous.each do |name, old_value|
      Object.send(:remove_const, name) if Object.const_defined?(name)
      Object.const_set(name, old_value) unless old_value == :__undefined__
    end
  end
end
