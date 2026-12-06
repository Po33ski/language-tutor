import type { Lesson } from "@/lib/api/types";

/** Topics that differ only in letter case or spacing are the same topic. Mirrors
 * `topic_key` in the backend (`app/domain/lessons/topics.py`), which keeps one spelling
 * per topic for new lessons. */
export function topicKey(topic: string): string {
  return topic.trim().split(/\s+/).join(" ").toLowerCase();
}

export interface TopicGroup {
  key: string;
  /** The spelling of the topic's latest lesson; new lessons on the topic use it too. */
  title: string;
  /** Newest first. */
  lessons: Lesson[];
}

/** Lessons grouped by topic, the most recently practiced topic first. The learner's main
 * topic is always there, even before its first lesson. `lessons` must be newest first,
 * as the API lists them. */
export function groupByTopic(lessons: Lesson[], mainTopic: string): TopicGroup[] {
  const groups = new Map<string, TopicGroup>();
  for (const lesson of lessons) {
    const key = topicKey(lesson.topic);
    const group = groups.get(key);
    if (group) group.lessons.push(lesson);
    else groups.set(key, { key, title: lesson.topic, lessons: [lesson] });
  }
  const mainKey = topicKey(mainTopic);
  if (!groups.has(mainKey)) {
    groups.set(mainKey, { key: mainKey, title: mainTopic.trim(), lessons: [] });
  }
  return [...groups.values()];
}
