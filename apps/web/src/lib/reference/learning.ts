/**
 * Learning Hub topic names, for search. Names and level only: the lesson
 * counts and per-path percentages that used to sit beside them were invented
 * (audit P0, 2026-12-22). Real lesson counts come from `GET /learning/courses`
 * and real progress from `GET /learning/progress`.
 */

export interface LearningTopicRef {
  name: string;
  tier: string;
}

export const LEARNING_TOPICS: LearningTopicRef[] = [
  { name: 'Trading Basics', tier: 'Beginner' },
  { name: 'Price Action', tier: 'Intermediate' },
  { name: 'Indicators', tier: 'Intermediate' },
  { name: 'Market Structure', tier: 'Intermediate' },
  { name: 'Risk Management', tier: 'All levels' },
  { name: 'Psychology', tier: 'All levels' },
  { name: 'Backtesting', tier: 'Advanced' },
  { name: 'Historical Case Studies', tier: 'Advanced' },
];

export const LEARNING_PATH_NAMES: string[] = ['New Trader Foundations', 'Options Essentials', 'Disciplined Execution'];
