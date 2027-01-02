module RedmineKanban
  class TimetableActivityReader
    def initialize(project:)
      @project = project
    end

    def read
      activities = @project.activities
                           .to_a
                           .sort_by { |activity| [activity.position.to_i, activity.id.to_i] }
                           .map do |activity|
        {
          id: activity.id,
          name: activity.name,
          is_default: activity.is_default ? true : false
        }
      end

      { ok: true, activities: activities }
    end
  end
end
