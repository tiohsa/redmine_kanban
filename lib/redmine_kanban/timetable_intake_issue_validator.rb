require_relative 'permission_policy'
require_relative 'service_response'

module RedmineKanban
  class TimetableIntakeIssueValidator
    include ServiceResponse

    def initialize(user:, permission_policy: nil)
      @user = user
      @permission_policy = permission_policy || PermissionPolicy.new(user: user)
    end

    def validate(issue_id:)
      id = normalize_positive_id(issue_id)
      issue = id ? Issue.visible(@user).includes(:project, :status).find_by(id: id) : nil
      return error_response(I18n.t('redmine_kanban.error_issue_not_found'), status: :not_found, code: 'ISSUE_NOT_FOUND') unless issue

      time_tracking_enabled = issue.project.module_enabled?(:time_tracking) ? true : false
      can_log_time = time_tracking_enabled && (@permission_policy.can_log_time?(issue.project) ? true : false)

      {
        ok: true,
        issue: {
          id: issue.id,
          subject: issue.subject,
          project_id: issue.project_id,
          project_name: issue.project.name,
          status_id: issue.status_id,
          is_closed: issue.closed? ? true : false,
          time_tracking_enabled: time_tracking_enabled,
          can_log_time: can_log_time
        }
      }
    end

    private

    def normalize_positive_id(value)
      return value.positive? ? value : nil if value.is_a?(Integer)
      return nil unless value.is_a?(String)
      return nil unless value.match?(/\A\d+\z/)

      parsed = value.to_i
      parsed.positive? ? parsed : nil
    end
  end
end
