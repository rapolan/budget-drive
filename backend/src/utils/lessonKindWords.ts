/**
 * The kind of a lesson in the words of the app (frontend utils/lessonKind.ts,
 * docs/ARCHITECTURE.md §119), for emails and calendar entries.
 */
const WORDS: Record<string, string> = {
  behind_wheel: 'Behind the wheel',
  classroom: 'Classroom',
  road_test_prep: 'Road test prep',
};

export function lessonKindWords(kind: string): string {
  const plain = kind.replace(/_/g, ' ');
  return WORDS[kind] ?? plain.charAt(0).toUpperCase() + plain.slice(1);
}
