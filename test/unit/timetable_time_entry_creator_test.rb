require 'date'
require 'minitest/autorun'
require_relative '../../lib/redmine_kanban/timetable_time_entry_creator'

class RedmineKanbanTimetableTimeEntryCreatorTest < Minitest::Test
  Activity = Struct.new(:id, :name, :is_default)

  FakeProject = Struct.new(:id, :name, :time_tracking_enabled, :activities) do
    def module_enabled?(mod)
      mod == :time_tracking && time_tracking_enabled
    end
  end

  FakeIssue = Struct.new(:id, :project)

  class FakeErrors
    attr_reader :messages

    def initialize(messages = {})
      @messages = messages
    end

    def full_messages
      @messages.flat_map { |field, errs| errs.map { |err| "#{field} #{err}" } }
    end
  end

  class FakeTimeEntry
    attr_accessor :id, :project, :issue, :user, :author, :hours, :activity_id, :spent_on, :comments
    attr_reader :errors, :saved

    def initialize(project:, issue:, user:, hours:, activity_id:, spent_on:, comments:)
      @id = 101
      @project = project
      @issue = issue
      @user = user
      @hours = hours
      @activity_id = activity_id
      @spent_on = spent_on
      @comments = comments
      @errors = FakeErrors.new
      @saved = false
    end

    def issue_id
      @issue&.id
    end

    def project_id
      @project&.id
    end

    def save
      @saved = true
      true
    end
  end

  class FakeTimeEntryWithoutAuthor
    attr_accessor :id, :project, :issue, :user, :hours, :activity_id, :spent_on, :comments
    attr_reader :errors

    def initialize(project:, issue:, user:, hours:, activity_id:, spent_on:, comments:)
      @id = 102
      @project = project
      @issue = issue
      @user = user
      @hours = hours
      @activity_id = activity_id
      @spent_on = spent_on
      @comments = comments
      @errors = FakeErrors.new
    end

    def issue_id
      @issue&.id
    end

    def project_id
      @project&.id
    end

    def save
      true
    end
  end

  def setup
    @today = Date.new(2026, 5, 1)
    @default_activity = Activity.new(10, 'Development', true)
    @other_activity = Activity.new(20, 'Review', false)
    @project = FakeProject.new(7, 'Alpha', true, [@default_activity, @other_activity])
    @issue = FakeIssue.new(42, @project)
    @user = fake_user(:log_time, today: @today)
  end

  def test_create_succeeds_with_explicit_valid_params
    created = []
    entry_class = recording_entry_class(created)

    result = with_stubs(issue: @issue, entry_class: entry_class) do
      RedmineKanban::TimetableTimeEntryCreator.new(user: @user).create(
        params: {
          'issue_id' => '42',
          'hours' => '1.5',
          'activity_id' => '20',
          'spent_on' => '2026-04-30',
          'comments' => 'Focus block'
        }
      )
    end

    assert_equal(
      {
        ok: true,
        http_status: :created,
        time_entry: {
          id: 101,
          issue_id: 42,
          project_id: 7,
          hours: 1.5,
          activity_id: 20,
          spent_on: '2026-04-30',
          comments: 'Focus block'
        }
      },
      result
    )
    assert_same @user, created.first.user
    assert_same @user, created.first.author
  end

  def test_create_defaults_spent_on_activity_and_comments_when_blank
    created = []
    entry_class = recording_entry_class(created)

    result = with_stubs(issue: @issue, entry_class: entry_class) do
      RedmineKanban::TimetableTimeEntryCreator.new(user: @user).create(
        params: { issue_id: 42, hours: 0.5, spent_on: '   ', activity_id: '', comments: nil }
      )
    end

    assert_equal true, result[:ok]
    assert_equal :created, result[:http_status]
    assert_equal 10, result.dig(:time_entry, :activity_id)
    assert_equal '2026-05-01', result.dig(:time_entry, :spent_on)
    assert_equal '', result.dig(:time_entry, :comments)
  end

  def test_create_falls_back_to_project_scoped_default_activity_when_project_has_none
    project = FakeProject.new(7, 'Alpha', true, [Activity.new(20, 'Review', false)])
    issue = FakeIssue.new(42, project)
    project_default = Activity.new(99, 'Project Default Override', true)
    created = []
    default_calls = []

    result = with_stubs(
      issue: issue,
      entry_class: recording_entry_class(created),
      default_activity: project_default,
      default_calls: default_calls
    ) do
      RedmineKanban::TimetableTimeEntryCreator.new(user: @user).create(
        params: { issue_id: 42, hours: 1 }
      )
    end

    assert_equal true, result[:ok]
    assert_equal 99, result.dig(:time_entry, :activity_id)
    assert_equal [project], default_calls
  end

  def test_create_ignores_client_supplied_user_id_and_author_id
    created = []

    result = with_stubs(issue: @issue, entry_class: recording_entry_class(created)) do
      RedmineKanban::TimetableTimeEntryCreator.new(user: @user).create(
        params: {
          issue_id: 42,
          hours: 1,
          user_id: 999,
          author_id: 888,
          'user_id' => 777,
          'author_id' => 666
        }
      )
    end

    assert_equal true, result[:ok]
    assert_same @user, created.first.user
    assert_same @user, created.first.author
  end

  def test_create_returns_not_found_for_invalid_or_invisible_issue_id
    created = []
    entry_class = recording_entry_class(created)

    with_stubs(issue: nil, entry_class: entry_class) do
      creator = RedmineKanban::TimetableTimeEntryCreator.new(user: @user)

      ['0', '-1', 'abc', "42\n", nil, 42.5, '42'].each do |issue_id|
        result = creator.create(params: { issue_id: issue_id, hours: 1 })
        assert_equal false, result[:ok]
        assert_equal :not_found, result[:http_status]
        assert_equal 'ISSUE_NOT_FOUND', result.dig(:error, :code)
        assert_equal 'tr:redmine_kanban.error_issue_not_found', result[:message]
      end
    end

    assert_equal 0, created.length
  end

  def test_create_returns_forbidden_when_time_tracking_module_disabled
    disabled_project = FakeProject.new(7, 'Alpha', false, [@default_activity])
    disabled_issue = FakeIssue.new(42, disabled_project)
    created = []

    result = with_stubs(issue: disabled_issue, entry_class: recording_entry_class(created)) do
      RedmineKanban::TimetableTimeEntryCreator.new(
        user: @user,
        permission_policy: fake_policy(true)
      ).create(params: { issue_id: 42, hours: 1 })
    end

    assert_forbidden(result)
    assert_equal 0, created.length
  end

  def test_create_returns_forbidden_when_log_time_permission_denied
    created = []

    result = with_stubs(issue: @issue, entry_class: recording_entry_class(created)) do
      RedmineKanban::TimetableTimeEntryCreator.new(user: fake_user(today: @today)).create(
        params: { issue_id: 42, hours: 1 }
      )
    end

    assert_forbidden(result)
    assert_equal 0, created.length
  end

  def test_create_rejects_invalid_hours
    invalid_hours = [0, -1, Float::NAN, Float::INFINITY, -Float::INFINITY, '', '0', '-0.5', 'abc', '1e3', '9' * 400, "1.5\n", nil, true]
    created = []

    with_stubs(issue: @issue, entry_class: recording_entry_class(created)) do
      creator = RedmineKanban::TimetableTimeEntryCreator.new(user: @user)

      invalid_hours.each do |hours|
        result = creator.create(params: { issue_id: 42, hours: hours })
        assert_equal :unprocessable_entity, result[:http_status], "Expected 422 for hours=#{hours.inspect}"
        assert_equal ['tr:redmine_kanban.error_invalid_hours'], result[:field_errors][:hours], "Expected hours error for #{hours.inspect}"
      end
    end

    assert_equal 0, created.length
  end

  def test_create_accepts_positive_numeric_and_signed_decimal_string_hours
    valid_hours = [[1, 1.0], [0.25, 0.25], ['+1.5', 1.5], ['2.0', 2.0], [Rational(3, 2), 1.5]]
    created = []

    with_stubs(issue: @issue, entry_class: recording_entry_class(created)) do
      creator = RedmineKanban::TimetableTimeEntryCreator.new(user: @user)

      valid_hours.each do |input, expected|
        result = creator.create(params: { issue_id: 42, hours: input })
        assert_equal true, result[:ok], "Expected success for hours=#{input.inspect}"
        assert_equal expected, result.dig(:time_entry, :hours)
      end
    end

    assert_equal valid_hours.length, created.length
  end

  def test_create_rejects_invalid_spent_on
    invalid_dates = ['2026-02-30', '2026/05/01', 'not-a-date', "2026-05-01\n", 20260501]
    created = []

    with_stubs(issue: @issue, entry_class: recording_entry_class(created)) do
      creator = RedmineKanban::TimetableTimeEntryCreator.new(user: @user)

      invalid_dates.each do |spent_on|
        result = creator.create(params: { issue_id: 42, hours: 1, spent_on: spent_on })
        assert_equal :unprocessable_entity, result[:http_status], "Expected 422 for spent_on=#{spent_on.inspect}"
        assert_equal ['tr:redmine_kanban.error_invalid_spent_on'], result[:field_errors][:spent_on]
      end
    end

    assert_equal 0, created.length
  end

  def test_create_rejects_invalid_or_unavailable_activity_id
    invalid_activities = [0, -2, 'abc', "10\n", 999, '999']
    created = []

    with_stubs(issue: @issue, entry_class: recording_entry_class(created)) do
      creator = RedmineKanban::TimetableTimeEntryCreator.new(user: @user)

      invalid_activities.each do |activity_id|
        result = creator.create(params: { issue_id: 42, hours: 1, activity_id: activity_id })
        assert_equal :unprocessable_entity, result[:http_status], "Expected 422 for activity_id=#{activity_id.inspect}"
        assert_equal ['tr:redmine_kanban.error_invalid_activity'], result[:field_errors][:activity_id]
        refute_equal 'DEFAULT_ACTIVITY_REQUIRED', result.dig(:error, :code)
      end
    end

    assert_equal 0, created.length
  end

  def test_create_rejects_missing_default_activity_when_omitted
    project = FakeProject.new(7, 'Alpha', true, [])
    issue = FakeIssue.new(42, project)
    created = []
    default_calls = []

    result = with_stubs(
      issue: issue,
      entry_class: recording_entry_class(created),
      default_activity: nil,
      default_calls: default_calls
    ) do
      RedmineKanban::TimetableTimeEntryCreator.new(user: @user).create(
        params: { issue_id: 42, hours: 1 }
      )
    end

    assert_equal :unprocessable_entity, result[:http_status]
    assert_equal 'DEFAULT_ACTIVITY_REQUIRED', result.dig(:error, :code)
    assert_equal 'tr:redmine_kanban.error_default_activity_required', result[:message]
    assert_equal ['tr:redmine_kanban.error_default_activity_required'], result[:field_errors][:activity_id]
    assert_equal [project], default_calls
    assert_equal 0, created.length
  end

  def test_create_collects_multiple_field_errors_in_one_response
    created = []

    result = with_stubs(issue: @issue, entry_class: recording_entry_class(created)) do
      RedmineKanban::TimetableTimeEntryCreator.new(user: @user).create(
        params: { issue_id: 42, hours: -1, spent_on: '2026-99-99', activity_id: 999 }
      )
    end

    assert_equal false, result[:ok]
    assert_equal :unprocessable_entity, result[:http_status]
    assert_equal(
      {
        hours: ['tr:redmine_kanban.error_invalid_hours'],
        spent_on: ['tr:redmine_kanban.error_invalid_spent_on'],
        activity_id: ['tr:redmine_kanban.error_invalid_activity']
      },
      result[:field_errors]
    )
    assert_equal 0, created.length
  end

  def test_create_returns_unprocessable_entity_when_save_fails
    failing_entry_class = Class.new(FakeTimeEntry) do
      def save
        @errors = FakeErrors.new(custom_field_values: ['cannot be blank'], hours: ['is invalid'])
        false
      end
    end

    result = with_stubs(issue: @issue, entry_class: failing_entry_class) do
      RedmineKanban::TimetableTimeEntryCreator.new(user: @user).create(
        params: { issue_id: 42, hours: 1 }
      )
    end

    assert_equal false, result[:ok]
    assert_equal :unprocessable_entity, result[:http_status]
    assert_equal 'custom_field_values cannot be blank, hours is invalid', result[:message]
    assert_equal(
      { 'custom_field_values' => ['cannot be blank'], 'hours' => ['is invalid'] },
      result[:field_errors]
    )
  end

  def test_create_supports_time_entry_without_author_setter
    result = with_stubs(issue: @issue, entry_class: FakeTimeEntryWithoutAuthor) do
      RedmineKanban::TimetableTimeEntryCreator.new(user: @user).create(
        params: { issue_id: 42, hours: 1 }
      )
    end

    assert_equal true, result[:ok]
    assert_equal 102, result.dig(:time_entry, :id)
  end

  private

  def assert_forbidden(result)
    assert_equal false, result[:ok]
    assert_equal :forbidden, result[:http_status]
    assert_equal 'TIME_TRACKING_FORBIDDEN', result.dig(:error, :code)
    assert_equal 'tr:redmine_kanban.error_time_tracking_forbidden', result[:message]
  end

  def fake_user(*permissions, today:)
    Object.new.tap do |user|
      user.define_singleton_method(:today) { today }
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

  def recording_entry_class(created)
    Class.new(FakeTimeEntry) do
      define_method(:initialize) do |**kwargs|
        super(**kwargs)
        created << self
      end
    end
  end

  def fake_issue_scope(issue)
    Object.new.tap do |issue_class|
      issue_class.define_singleton_method(:visible) do |_user|
        scope = Object.new
        scope.define_singleton_method(:includes) do |*_associations|
          finder = Object.new
          finder.define_singleton_method(:find_by) { |id:| issue && issue.id == id ? issue : nil }
          finder
        end
        scope
      end
    end
  end

  def with_stubs(issue:, entry_class:, default_activity: @default_activity, default_calls: nil)
    i18n_stub = Object.new
    i18n_stub.define_singleton_method(:t) { |key| "tr:#{key}" }
    activity_class = Object.new
    activity_class.define_singleton_method(:default) do |project|
      default_calls << project if default_calls
      default_activity
    end

    constants = {
      I18n: i18n_stub,
      Issue: fake_issue_scope(issue),
      TimeEntry: entry_class,
      TimeEntryActivity: activity_class
    }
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
