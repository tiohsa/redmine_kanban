Rails.application.routes.draw do
  get 'projects/:project_id/gantt', to: 'redmine_kanban/redirects#gantt'
  get 'projects/:project_id/kanban', to: 'redmine_kanban/kanban#show', as: 'redmine_kanban'

  scope 'projects/:project_id/kanban', module: 'redmine_kanban' do
    get 'data', to: 'api#index', as: 'redmine_kanban_data'
    get 'metadata', to: 'api#metadata', as: 'redmine_kanban_metadata'
    get 'bootstrap', to: 'api#bootstrap', as: 'redmine_kanban_bootstrap'
    get 'issues/entities', to: 'api#entities', as: 'redmine_kanban_issue_entities'
    get 'counts', to: 'api#counts', as: 'redmine_kanban_counts'
    get 'trackers', to: 'api#trackers', as: 'redmine_kanban_trackers'
    get 'timetable/activities', to: 'api#timetable_activities', as: 'redmine_kanban_timetable_activities'
    get 'timetable/intake_issue/:id', to: 'api#timetable_intake_issue', as: 'redmine_kanban_timetable_intake_issue'
    post 'timetable/time_entries', to: 'api#timetable_create_time_entry', as: 'redmine_kanban_timetable_create_time_entry'
    patch 'issues/:id/move', to: 'api#move', as: 'redmine_kanban_move_issue'
    patch 'issues/:id', to: 'api#update', as: 'redmine_kanban_update_issue'
    delete 'issues/:id', to: 'api#destroy', as: 'redmine_kanban_delete_issue'
    post 'issues', to: 'api#create', as: 'redmine_kanban_create_issue'
    post 'issues/bulk', to: 'api#bulk_create', as: 'redmine_kanban_bulk_create_issues'
  end
end
