import React, { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { lessonsApi } from '@/api';
import type { NoteRemovalReason, NoteVersion } from '@/api/lessons';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { windowChoice } from '@/components/common/windowLook';
import { useAuth } from '@/contexts/AuthContext';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { useSendOnce } from '@/hooks/useSendOnce';
import type { Lesson } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { monthDay } from '@/utils/lessonsCalendar';

const REASONS: [NoteRemovalReason, string][] = [
  ['private_information', 'Private information'],
  ['wrong_student', 'Wrong student'],
  ['other', 'Other'],
];

/**
 * The after-lesson note of a lesson and how it came to be (docs/ARCHITECTURE.md
 * §72). The server decides who gets which versions; a viewer isn't asked for,
 * and has the newest text only, from the lesson.
 */
export function useNoteHistory(lesson: Pick<Lesson, 'id' | 'instructorNote' | 'instructorNoteUpdatedAt'>): { note: string | null; versions: NoteVersion[] } {
  const { user } = useAuth();
  const { data } = useQuery({
    // With the time of the last change: a lesson that comes with a newer note asks again.
    queryKey: ['lesson-note-versions', lesson.id, lesson.instructorNoteUpdatedAt ?? null],
    queryFn: () => lessonsApi.getNoteVersions(lesson.id),
    enabled: Boolean(lesson.instructorNote || lesson.instructorNoteUpdatedAt) && Boolean(user) && user?.role !== 'viewer',
    retry: false,
  });
  const versions = data?.data ?? [];
  const newest = versions.find((version) => version.isNewest);
  return { note: (newest ? newest.note : lesson.instructorNote) || null, versions };
}

const Quiet: React.FC<React.ComponentProps<typeof Button>> = (props) => (
  <Button variant="ghost" {...props} className={`-ml-2 min-h-[44px] !justify-start !px-2 text-left !text-sm ${props.className ?? ''}`} />
);

/**
 * Below the newest text: what happened to it when there is none, "Earlier
 * versions" when there are any, and for the owner a way to remove a text.
 */
export const NoteHistory: React.FC<{ lessonId: string; versions: NoteVersion[] }> = ({ lessonId, versions }) => {
  const { user } = useAuth();
  const { today } = useSchoolClock();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<NoteVersion | null>(null);
  const listId = useId();
  if (versions.length === 0) return null;

  const newest = versions.find((version) => version.isNewest);
  const earlier = versions.filter((version) => !version.isNewest);
  const day = (date: string | null) => (date ? monthDay(date) + (today && date.slice(0, 4) !== today.slice(0, 4) ? `, ${date.slice(0, 4)}` : '') : null);
  const written = ({ writtenOn, writtenByName }: NoteVersion) => `${day(writtenOn) ?? 'Date not known'}, ${writtenByName ?? 'name not known'}`;
  const by = (what: string, on: string | null, who: string | null) => `${what}${on ? ` on ${day(on)}` : ''}${who ? ` by ${who}` : ''}`;
  /** What stands in the place of a text that isn't there. */
  const instead = (version: NoteVersion) =>
    version.kind === 'cleared'
      ? by('Note cleared', version.writtenOn, version.writtenByName)
      : `${by('Text removed', version.removedOn, version.removedByName)}. ${REASONS.find(([reason]) => reason === version.removedReason)?.[1] ?? 'Other'}.`;
  const removeButton = (version: NoteVersion) =>
    user?.role === 'owner' && version.kind === 'text' && (
      <Quiet className="!text-tx-secondary" aria-label={`Remove this text, ${written(version)}`} onClick={() => setRemoving(version)}>Remove text</Quiet>
    );

  return (
    <div className="mt-1 text-sm text-tx-secondary">
      {newest && newest.kind !== 'text' && <p className="break-words [overflow-wrap:anywhere]">{instead(newest)}</p>}
      <div className="flex flex-wrap items-center gap-x-4">
        {newest && removeButton(newest)}
        {earlier.length > 0 && (
          <Quiet aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen(!open)}>
            {earlier.length === 1 ? 'Earlier version' : `Earlier versions (${earlier.length})`}
            <ChevronDown className={`h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
          </Quiet>
        )}
      </div>
      {open && (
        <ol id={listId} className="space-y-3 border-l-2 border-edge pl-3">
          {earlier.map((version) => (
            <li key={version.id} className="break-words [overflow-wrap:anywhere]">
              {version.kind === 'text' ? (
                <>
                  <p className="font-semibold text-tx-primary">{written(version)}</p>
                  <p className="whitespace-pre-wrap">{version.note}</p>
                  {removeButton(version)}
                </>
              ) : (
                <p>{instead(version)}</p>
              )}
            </li>
          ))}
        </ol>
      )}
      {removing && <RemoveNoteTextWindow lessonId={lessonId} version={removing} written={written(removing)} onClose={() => setRemoving(null)} />}
    </div>
  );
};

/** The owner's question before a text goes for good. */
export const RemoveNoteTextWindow: React.FC<{ lessonId: string; version: NoteVersion; written: string; onClose: () => void }> = ({ lessonId, version, written, onClose }) => {
  const [reason, setReason] = useState<NoteRemovalReason | null>(null);
  const queryClient = useQueryClient();
  const sendOnce = useSendOnce();
  const remove = useMutation({
    mutationFn: (why: NoteRemovalReason) => lessonsApi.removeNoteText(lessonId, version.id, why),
    onSuccess: () => {
      onClose();
      // Lessons, a student's page, Today: it may be shown in any of them.
      void queryClient.invalidateQueries();
    },
  });

  return (
    <GlassWindow
      title="Remove this text?"
      width="sm"
      onClose={onClose}
      saving={remove.isPending}
      dirty={reason !== null}
      footer={
        <>
          <Button variant="secondary" disabled={remove.isPending} onClick={onClose}>Keep it</Button>
          <Button variant="destructive" disabled={!reason} loading={remove.isPending} onClick={() => sendOnce(() => remove.mutateAsync(reason!))}>Remove text</Button>
        </>
      }
    >
      <WindowCard className="space-y-2">
        <p className="font-semibold text-tx-primary">{written}</p>
        <p className="line-clamp-6 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{version.note}</p>
      </WindowCard>
      <WindowCard>
        <fieldset disabled={remove.isPending} className="space-y-2">
          <legend className="mb-1.5 text-[0.9375rem] font-semibold leading-5 text-tx-primary">Why?</legend>
          {REASONS.map(([value, label]) => (
            <label key={value} className={windowChoice(reason === value)}>
              <input type="radio" name="note-removal-reason" value={value} checked={reason === value} onChange={() => setReason(value)} className="h-5 w-5 shrink-0 accent-primary" />
              {label}
            </label>
          ))}
        </fieldset>
      </WindowCard>
      <WindowCard className="space-y-2">
        <p className="text-tx-primary">Nobody will see it in the app again. This can&apos;t be undone.</p>
        {version.isNewest && <p>The lesson will have no note. It doesn&apos;t go back to an earlier version.</p>}
        <p>Copies can remain in backups, in calendar events of lessons that are over, and in older entries of the logbook.</p>
      </WindowCard>
      {remove.isError && <WindowProblem>{apiErrorMessage(remove.error, "Couldn't remove the text. Try again.")}</WindowProblem>}
    </GlassWindow>
  );
};
