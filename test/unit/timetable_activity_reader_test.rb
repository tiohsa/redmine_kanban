require 'minitest/autorun'
require_relative '../../lib/redmine_kanban/timetable_activity_reader'

class RedmineKanbanTimetableActivityReaderTest < Minitest::Test
  Activity = Struct.new(:id, :name, :position, :is_default)
  FakeProject = Struct.new(:activities)

  def test_read_returns_activities_sorted_by_position_then_id
    activities = [
      Activity.new(30, 'Testing', 2, false),
      Activity.new(20, 'Design', 1, false),
      Activity.new(10, 'Development', 1, true),
      Activity.new(5, 'Uncategorized', nil, false)
    ]

    result = RedmineKanban::TimetableActivityReader.new(project: FakeProject.new(activities)).read

    assert_equal true, result[:ok]
    assert_equal(
      [
        { id: 5, name: 'Uncategorized', is_default: false },
        { id: 10, name: 'Development', is_default: true },
        { id: 20, name: 'Design', is_default: false },
        { id: 30, name: 'Testing', is_default: false }
      ],
      result[:activities]
    )
  end

  def test_read_coerces_is_default_to_strict_boolean
    activities = [
      Activity.new(1, 'Nil default', 1, nil),
      Activity.new(2, 'Truthy default', 2, 'yes')
    ]

    result = RedmineKanban::TimetableActivityReader.new(project: FakeProject.new(activities)).read

    assert_same false, result[:activities][0][:is_default]
    assert_same true, result[:activities][1][:is_default]
  end

  def test_read_returns_empty_list_when_project_has_no_activities
    result = RedmineKanban::TimetableActivityReader.new(project: FakeProject.new([])).read

    assert_equal({ ok: true, activities: [] }, result)
  end
end
