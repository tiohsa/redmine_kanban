# frozen_string_literal: true

password = 'admin1234'

admin = User.find_by(login: 'admin') || User.where(admin: true).first
unless admin
  admin = User.new(
    login: 'admin',
    firstname: 'Admin',
    lastname: 'User',
    mail: 'admin@example.com',
    admin: true,
    language: 'en',
    status: User::STATUS_ACTIVE
  )
end

admin.password = password
admin.password_confirmation = password
admin.must_change_passwd = false if admin.respond_to?(:must_change_passwd=)
admin.save!

project = Project.find_or_initialize_by(identifier: 'ecookbook')
required_modules = ['issue_tracking', 'time_tracking', 'redmine_kanban']
if project.new_record?
  project.name = 'eCookbook'
  project.is_public = true
end
project.enabled_module_names = project.enabled_module_names | required_modules
project.save!

tracker = Tracker.first
status = IssueStatus.first
raise 'tracker not found' unless tracker
raise 'issue status not found' unless status

project.trackers << tracker unless project.trackers.exists?(tracker.id)

native_project = Project.find_or_initialize_by(identifier: 'kanban-native')
native_project.name = 'Kanban Native E2E'
native_project.is_public = true
native_project.enabled_module_names = required_modules
native_project.save!
native_project.trackers << tracker unless native_project.trackers.exists?(tracker.id)

# Swimlane moves need an assignable member as well as the unassigned lane.
assignable_role = Role.where(builtin: 0, assignable: true).first
raise 'assignable role not found' unless assignable_role
native_membership = Member.find_or_initialize_by(project: native_project, user: admin)
native_membership.roles = native_membership.roles | [assignable_role]
native_membership.save!

# Categories for category swimlane E2E tests (does not alter issue count).
IssueCategory.find_or_create_by!(project: native_project, name: 'Kanban Cat A')
IssueCategory.find_or_create_by!(project: native_project, name: 'Kanban Cat B')

# Dedicated private project and non-admin RBAC roles/users for permission E2E tests.
# Roles are intentionally non-assignable so existing assignable lanes remain unchanged.
private_project = Project.find_or_initialize_by(identifier: 'kanban-private')
private_project.name = 'Kanban Private E2E'
private_project.is_public = false
private_project.enabled_module_names = required_modules
private_project.save!
private_project.trackers << tracker unless private_project.trackers.exists?(tracker.id)

private_admin_membership = Member.find_or_initialize_by(project: private_project, user: admin)
private_admin_membership.roles = private_admin_membership.roles | [assignable_role]
private_admin_membership.save!

Issue.find_or_create_by!(
  project: private_project,
  subject: 'Kanban Private E2E issue'
) do |issue|
  issue.author = admin
  issue.tracker = tracker
  issue.status = status
end

readonly_role = Role.find_or_initialize_by(name: 'Kanban ReadOnly')
readonly_role.builtin = 0
readonly_role.assignable = false
readonly_role.permissions = [:view_issues, :view_redmine_kanban]
readonly_role.save!

noboard_role = Role.find_or_initialize_by(name: 'Kanban NoBoard')
noboard_role.builtin = 0
noboard_role.assignable = false
noboard_role.permissions = [:view_issues]
noboard_role.save!

{
  'kanban_viewer' => { mail: 'kanban_viewer@example.com', role: readonly_role },
  'kanban_noboard' => { mail: 'kanban_noboard@example.com', role: noboard_role },
  'kanban_outsider' => { mail: 'kanban_outsider@example.com', role: nil },
}.each do |login, attrs|
  user = User.find_or_initialize_by(login: login)
  if user.new_record?
    user.firstname = login.split('_').first.capitalize
    user.lastname = login.split('_').last.capitalize
    user.mail = attrs[:mail]
    user.admin = false
    user.language = 'en'
    user.status = User::STATUS_ACTIVE
  end
  user.password = password
  user.password_confirmation = password
  user.must_change_passwd = false if user.respond_to?(:must_change_passwd=)
  user.save!

  next unless attrs[:role]

  membership = Member.find_or_initialize_by(project: private_project, user: user)
  membership.roles = [attrs[:role]]
  membership.save!
end

native_parent_issue = Issue.find_or_create_by!(
  project: native_project,
  subject: 'Kanban E2E parent issue'
) do |issue|
  issue.author = admin
  issue.tracker = tracker
  issue.status = status
end

Issue.find_or_create_by!(
  project: native_project,
  subject: 'Kanban E2E nested child',
  parent: native_parent_issue
) do |issue|
  issue.author = admin
  issue.tracker = tracker
  issue.status = status
end

parent_issue = Issue.find_or_create_by!(
  project: project,
  subject: 'Kanban E2E parent issue'
) do |issue|
  issue.author = admin
  issue.tracker = tracker
  issue.status = status
end

child_issue = Issue.find_or_create_by!(
  project: project,
  subject: 'Kanban E2E nested child',
  parent: parent_issue
) do |issue|
  issue.author = admin
  issue.tracker = tracker
  issue.status = status
end

Issue.find_or_create_by!(
  project: project,
  subject: 'Kanban E2E grandchild',
  parent: child_issue
) do |issue|
  issue.author = admin
  issue.tracker = tracker
  issue.status = status
end

# A standalone card is needed for due-date writes. Redmine derives a parent
# Issue's dates from its children, so writing the parent cannot test persistence.
calendar_issue = Issue.find_or_create_by!(
  project: project,
  subject: 'Kanban E2E calendar issue'
) do |issue|
  issue.author = admin
  issue.tracker = tracker
  issue.status = status
end
calendar_issue.update_column(:due_date, nil)

# The recovery server needs a dynamic filter that narrows the initial scope
# without depending on snapshot operational lists.
if ENV['REDMINE_KANBAN_MAX_BOARD_ENTITIES'] == '2'
  recovery_tracker = Tracker.find_or_create_by!(name: 'Kanban Recovery Tracker') do |candidate|
    candidate.default_status = status
  end
  project.trackers << recovery_tracker unless project.trackers.exists?(recovery_tracker.id)
  calendar_issue.reload.update!(tracker: recovery_tracker)
end

if ENV['REDMINE_KANBAN_E2E_TREE_FIXTURE'] == '1'
  truncation_parent = Issue.find_or_initialize_by(
    project: project,
    subject: 'Kanban E2E truncation parent'
  )
  if truncation_parent.new_record?
    truncation_parent.author = admin
    truncation_parent.tracker = tracker
    truncation_parent.status = status
    truncation_parent.save!
  end

  target_child_count = 1_505
  existing_child_count = Issue.where(project: project, parent_id: truncation_parent.id)
                              .where('subject LIKE ?', 'Kanban E2E truncation child %')
                              .count
  (existing_child_count...target_child_count).each do |index|
    Issue.create!(
      project: project,
      parent: truncation_parent,
      subject: "Kanban E2E truncation child #{index + 1}",
      author: admin,
      tracker: tracker,
      status: status
    )
  end
  truncation_parent.update_column(:updated_on, Time.current)
end

# Keep the small mutation fixture on the first board page even when the
# optional high-fan-out fixture is enabled. Child Issues are part of the
# normal Issue page before they are folded into the parent tree, so normalize
# every fixture timestamp after seeding. This avoids relying on insertion
# timing or database timestamp precision to keep the parent ahead of the
# high-fan-out rows.
Issue.where(parent_id: parent_issue.id).update_all(updated_on: 1.day.ago)
if ENV['REDMINE_KANBAN_E2E_TREE_FIXTURE'] == '1'
  Issue.where(project: project, subject: 'Kanban E2E truncation parent')
       .update_all(updated_on: Time.current + 6.months)
  Issue.where(project: project)
       .where('subject LIKE ?', 'Kanban E2E truncation child %')
       .update_all(updated_on: 2.days.ago)
end
parent_issue.update_column(:updated_on, Time.current + 1.year)

puts 'E2E seed setup completed'
