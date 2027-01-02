require File.expand_path('../../../../test/test_helper', File.expand_path(__dir__))
require_relative '../../lib/redmine_kanban/board_labels'

class RedmineKanbanBoardLabelsTest < ActiveSupport::TestCase
  def test_labels_builds_values_from_translation_key_map
    RedmineKanban::BoardLabels::TRANSLATION_KEYS.each_value do |translation_key|
      I18n.stubs(:t).with(translation_key).returns("translated:#{translation_key}")
    end
    labels = build_labels

    expected_keys = RedmineKanban::BoardLabels::TRANSLATION_KEYS.keys
    assert_equal expected_keys, labels.keys

    RedmineKanban::BoardLabels::TRANSLATION_KEYS.each do |label_key, translation_key|
      assert_equal "translated:#{translation_key}", labels[label_key]
    end
  end

  def test_each_build_uses_the_current_locale_without_memoizing_translations
    english = I18n.with_locale(:en) { build_labels }
    japanese = I18n.with_locale(:ja) { build_labels }

    assert_equal I18n.t('redmine_kanban.label_all', locale: :en), english[:all]
    assert_equal I18n.t('redmine_kanban.label_all', locale: :ja), japanese[:all]
    refute_equal english[:all], japanese[:all]
    assert_equal 'Assignee, tracker, and priority filter choices exceed the limit and cannot be displayed. Select projects to narrow the choices.', english[:board_filter_options_incomplete]
    assert_equal '担当者・トラッカー・優先度の絞り込み候補が上限を超えたため表示できません。プロジェクトを選択して候補の範囲を絞り込んでください。', japanese[:board_filter_options_incomplete]
    assert_equal 'Loading filter choices…', english[:candidate_loading]
    assert_equal '絞り込み候補を読み込んでいます…', japanese[:candidate_loading]
    assert_equal 'Filter choices are temporarily unavailable.', english[:candidate_unavailable]
    assert_equal '絞り込み候補を一時的に取得できません。', japanese[:candidate_unavailable]
    assert_equal 'Board access could not be confirmed. Check that you are signed in and have permission, then retry.', english[:board_access_lost]
    assert_equal 'ボードへのアクセスを確認できません。ログイン状態や権限を確認して再試行してください。', japanese[:board_access_lost]
    assert_equal 'Color theme', english[:color_theme]
    assert_equal 'カラーテーマ', japanese[:color_theme]
    assert_equal 'Light', english[:color_theme_light]
    assert_equal 'ライト', japanese[:color_theme_light]
    assert_equal 'Dark', english[:color_theme_dark]
    assert_equal 'ダーク', japanese[:color_theme_dark]
    assert_equal 'Show all subtasks when parent matches assignee', english[:show_all_subtasks_on_parent_assignee]
    assert_equal '親が担当者に一致したら子をすべて表示', japanese[:show_all_subtasks_on_parent_assignee]
    assert_equal 'Morning triage & comms', english[:timetable_band_default_morning_triage]
    assert_equal '朝トリアージ・連絡枠', japanese[:timetable_band_default_morning_triage]
    assert_equal 'Lunch break', english[:timetable_band_default_lunch_break]
    assert_equal '昼休憩', japanese[:timetable_band_default_lunch_break]
    assert_equal english, I18n.with_locale(:en) { build_labels }
  end

  private

  def build_labels
    RedmineKanban::BoardLabels.build
  end
end
