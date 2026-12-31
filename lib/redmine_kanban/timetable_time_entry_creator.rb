require 'date'
require_relative 'permission_policy'
require_relative 'service_response'

module RedmineKanban
  class TimetableTimeEntryCreator
    include ServiceResponse

    HOURS_PATTERN = /\A[+-]?\d+(?:\.\d+)?\z/.freeze
    ISO_DATE_PATTERN = /\A\d{4}-\d{2}-\d{2}\z/.freeze

    def initialize(user:, permission_policy: nil)
      @user = user
      @permission_policy = permission_policy || PermissionPolicy.new(user: user)
    end

    def create(params:)
      id = normalize_positive_id(fetch_param(params, :issue_id))
      issue = id ? Issue.visible(@user).includes(:project).find_by(id: id) : nil
      return error_response(I18n.t('redmine_kanban.error_issue_not_found'), status: :not_found, code: 'ISSUE_NOT_FOUND') unless issue

      unless issue.project.module_enabled?(:time_tracking) && @permission_policy.can_log_time?(issue.project)
        return error_response(
          I18n.t('redmine_kanban.error_time_tracking_forbidden'),
          status: :forbidden,
          code: 'TIME_TRACKING_FORBIDDEN'
        )
      end

      field_errors = {}
      hours = parse_hours(fetch_param(params, :hours), field_errors)
      spent_on = parse_spent_on(fetch_param(params, :spent_on), field_errors)
      activity_id, activity_error_code = parse_activity_id(fetch_param(params, :activity_id), issue.project, field_errors)
      comments = fetch_param(params, :comments).to_s

      if field_errors.any?
        return error_response(
          field_errors.values.flatten.join(', '),
          status: :unprocessable_entity,
          field_errors: field_errors,
          code: activity_error_code
        )
      end

      entry = build_time_entry(
        issue: issue,
        hours: hours,
        activity_id: activity_id,
        spent_on: spent_on,
        comments: comments
      )

      if entry.save
        {
          ok: true,
          http_status: :created,
          time_entry: {
            id: entry.id,
            issue_id: entry.issue_id,
            project_id: entry.project_id,
            hours: entry.hours.to_f,
            activity_id: entry.activity_id,
            spent_on: entry.spent_on.iso8601,
            comments: entry.comments.to_s
          }
        }
      else
        error_response(
          entry.errors.full_messages.join(', '),
          status: :unprocessable_entity,
          field_errors: entry.errors.messages.transform_keys(&:to_s)
        )
      end
    end

    private

    def fetch_param(params, key)
      return nil unless params.respond_to?(:key?) && params.respond_to?(:[])
      return params[key] if params.key?(key)

      string_key = key.to_s
      return params[string_key] if params.key?(string_key)

      nil
    end

    def blank_value?(value)
      value.nil? || (value.is_a?(String) && value.strip.empty?)
    end

    def normalize_positive_id(value)
      return value.positive? ? value : nil if value.is_a?(Integer)
      return nil unless value.is_a?(String)
      return nil unless value.match?(/\A\d+\z/)

      parsed = value.to_i
      parsed.positive? ? parsed : nil
    end

    def parse_hours(raw, field_errors)
      float_value =
        if raw.is_a?(Numeric) && raw.real?
          raw.to_f
        elsif raw.is_a?(String) && raw.match?(HOURS_PATTERN)
          raw.to_f
        end

      if float_value && float_value.finite? && float_value.positive?
        float_value
      else
        field_errors[:hours] = [I18n.t('redmine_kanban.error_invalid_hours')]
        nil
      end
    end

    def parse_spent_on(raw, field_errors)
      return @user.today if blank_value?(raw)

      if raw.is_a?(String) && raw.match?(ISO_DATE_PATTERN)
        Date.iso8601(raw)
      else
        field_errors[:spent_on] = [I18n.t('redmine_kanban.error_invalid_spent_on')]
        nil
      end
    rescue ArgumentError
      field_errors[:spent_on] = [I18n.t('redmine_kanban.error_invalid_spent_on')]
      nil
    end

    def parse_activity_id(raw, project, field_errors)
      project_activities = project.activities.to_a

      if blank_value?(raw)
        default_activity = project_activities.find(&:is_default) || TimeEntryActivity.default(project)
        return [default_activity.id, nil] if default_activity

        field_errors[:activity_id] = [I18n.t('redmine_kanban.error_default_activity_required')]
        return [nil, 'DEFAULT_ACTIVITY_REQUIRED']
      end

      parsed = normalize_positive_id(raw)
      if parsed && project_activities.any? { |activity| activity.id == parsed }
        [parsed, nil]
      else
        field_errors[:activity_id] = [I18n.t('redmine_kanban.error_invalid_activity')]
        [nil, nil]
      end
    end

    def build_time_entry(issue:, hours:, activity_id:, spent_on:, comments:)
      entry = TimeEntry.new(
        project: issue.project,
        issue: issue,
        user: @user,
        hours: hours,
        activity_id: activity_id,
        spent_on: spent_on,
        comments: comments
      )
      entry.author = @user if entry.respond_to?(:author=)
      entry
    end
  end
end
