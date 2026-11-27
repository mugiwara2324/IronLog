import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Check from "lucide-react/dist/esm/icons/check.mjs";
import CheckCircle2 from "lucide-react/dist/esm/icons/circle-check.mjs";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down.mjs";
import ChevronUp from "lucide-react/dist/esm/icons/chevron-up.mjs";
import Cloud from "lucide-react/dist/esm/icons/cloud.mjs";
import CloudOff from "lucide-react/dist/esm/icons/cloud-off.mjs";
import LoaderCircle from "lucide-react/dist/esm/icons/loader-circle.mjs";
import Play from "lucide-react/dist/esm/icons/play.mjs";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw.mjs";

import { supabase } from "../../lib/supabase";
import { cancelActiveWorkout } from "../../services/activeWorkoutService";
import { useWorkoutTimer, type NextDurationTimer } from "../../contexts/WorkoutTimerContext";
import { expandDurationPlan, formatDuration, getDurationPlan, type DurationGroup } from "../../utils/durationPlan";

type SetEntry = {
  weight: number | string;
  reps: number | string;
  durationSeconds?: number | string;
  durationLabel?: string;
  durationGroup?: string;
  durationRound?: number;
  durationRounds?: number;
  durationStageIndex?: number;
  durationStageCount?: number;
  completed: boolean;
};

type ExerciseInfo = {
  id?: string;
  name?: string;
  muscles?: string[];
};

type WorkoutExerciseInfo = {
  id?: string;
  reps?: string | number;
  weight?: string | number;
  sets?: number;
  volume_multiplier?: number;
  duration_plan?: DurationGroup[] | null;
  rest_seconds?: number;
};

type SupabaseActiveExercise = {
  id: string;
  workout_id: string;
  exercise_id: string;
  order: number | null;
  done: boolean | null;
  sets: unknown;
  comment?: string | null;
};

type ExerciseRecordInfo = {
  id: string;
  max_weight: number | string;
  max_reps: number | string;
  max_volume: number | string;
};

type ActiveExercise = {
  id: string;
  workout_id: string;
  exercise_id: string;
  order: number;
  done: boolean;
  sets: SetEntry[];
  comment?: string;
  exercise?: ExerciseInfo | null;
  workoutExercise?: WorkoutExerciseInfo | null;
};

type SessionDraft = {
  userId: string;
  workoutId: string;
  activeWorkoutId: string | null;
  updatedAt: string;
  revision: number;
  dirty: boolean;
  exercises: ActiveExercise[];
};

type SyncStatus = "saved" | "saving" | "pending" | "offline" | "error";

function cacheKey(userId: string, workoutId: string) {
  return `ironlog:active-workout:${userId}:${workoutId}`;
}

function readDraft(key: string): SessionDraft | null {
  try {
    const value = localStorage.getItem(key);
    return value ? (JSON.parse(value) as SessionDraft) : null;
  } catch {
    return null;
  }
}

function targetRepRange(value: unknown) {
  const text = String(value ?? "");
  if (/\d+(?:[.,]\d+)?(?:\s*(?:-|–|—|à|a|to)\s*\d+(?:[.,]\d+)?)?\s*(?:minutes?|mins?|secondes?|seconds?|secs?|s)\s*$/i.test(text)) return null;
  const rangeMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:-|–|—|à|a|to)\s*(\d+(?:[.,]\d+)?)/i);
  if (rangeMatch) {
    const first = Number(rangeMatch[1].replace(",", "."));
    const second = Number(rangeMatch[2].replace(",", "."));
    if (Number.isFinite(first) && Number.isFinite(second)) {
      return { min: Math.min(first, second), max: Math.max(first, second) };
    }
  }

  const numbers = text.match(/\d+(?:[.,]\d+)?/g)?.map((part) => Number(part.replace(",", ".")));
  const exact = numbers?.at(-1);
  return exact !== undefined && Number.isFinite(exact) ? { min: exact, max: exact } : null;
}

function normalizeExercise(
  item: SupabaseActiveExercise,
  workoutId: string,
  exercise: ExerciseInfo | null,
  workoutExercise: WorkoutExerciseInfo | null,
): ActiveExercise {
  const rawSets: unknown[] = Array.isArray(item.sets) ? item.sets : [];
  const durationPlan = getDurationPlan(workoutExercise?.duration_plan, workoutExercise?.reps, workoutExercise?.sets);
  const expandedPlan = expandDurationPlan(durationPlan);
  const sets: SetEntry[] = rawSets.map((value, index) => {
    const set = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const weight = set.weight;
    const reps = set.reps;
    const plannedSegment = expandedPlan[index];
    return {
      weight: typeof weight === "number" || typeof weight === "string" ? weight : 0,
      reps: typeof reps === "number" || typeof reps === "string" ? reps : 0,
      ...(durationPlan.length ? {
        durationSeconds: typeof set.durationSeconds === "number" || typeof set.durationSeconds === "string"
          ? set.durationSeconds
          : typeof reps === "number" || typeof reps === "string" ? reps : plannedSegment?.durationSeconds ?? 0,
        durationLabel: typeof set.durationLabel === "string" ? set.durationLabel : plannedSegment?.name ?? "Phase chronométrée",
        durationGroup: typeof set.durationGroup === "string" ? set.durationGroup : plannedSegment?.groupName ?? "Bloc",
        durationRound: typeof set.durationRound === "number" ? set.durationRound : plannedSegment?.repetition ?? 1,
        durationRounds: typeof set.durationRounds === "number" ? set.durationRounds : plannedSegment?.repetitions ?? 1,
        durationStageIndex: typeof set.durationStageIndex === "number" ? set.durationStageIndex : plannedSegment?.stageIndex ?? 0,
        durationStageCount: typeof set.durationStageCount === "number" ? set.durationStageCount : plannedSegment?.stageCount ?? 1,
      } : {}),
      completed: Boolean(set.completed || item.done),
    };
  });
  const done = sets.length > 0 && sets.every((set) => set.completed);

  return {
    ...item,
    workout_id: workoutId,
    order: Number(item.order ?? 0),
    done,
    sets,
    comment: item.comment ?? "",
    exercise,
    workoutExercise: workoutExercise ? { ...workoutExercise, duration_plan: durationPlan } : null,
  };
}

function getBestWeight(sets: SetEntry[]) {
  const completed = sets.filter((set) => set.completed);
  if (completed.length === 0) return 0;
  return Math.max(...completed.map((set) => Number(set.weight) || 0));
}

export default function WorkoutActive() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [exercises, setExercises] = useState<ActiveExercise[]>([]);
  const [workoutName, setWorkoutName] = useState("");
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [finishing, setFinishing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("saved");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [expandedExerciseId, setExpandedExerciseId] = useState<string | null>(null);
  const [setError, setSetError] = useState<{ exerciseId: string; message: string } | null>(null);
  const [pendingDurationStart, setPendingDurationStart] = useState<{ exerciseId: string; setIndex: number; seconds: number; label: string } | null>(null);
  const {
    timer: sessionTimer,
    attachWorkout,
    clearWorkout,
    startRestTimer: setRestTimer,
    startDurationTimer: setDurationTimer,
    resumeTimer: resumeSessionTimer,
    stopTimer,
    resetTimer,
    acknowledgeCompletion,
  } = useWorkoutTimer();

  const latestExercises = useRef<ActiveExercise[]>([]);
  const revision = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saveTimer = useRef<number | null>(null);
  const retryTimer = useRef<number | null>(null);
  const retryDelay = useRef(1000);
  const currentUserId = useRef<string | null>(null);
  const currentWorkoutId = useRef<string | undefined>(id);
  const currentActiveWorkoutId = useRef<string | null>(null);
  const currentCacheKey = useRef<string | null>(null);
  const startedAt = useRef(new Date().toISOString());
  const validateSetRef = useRef<(exerciseId: string, setIndex: number, durationOverride?: number, startRest?: boolean) => void>(() => undefined);

  const loadExercises = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMessage(null);

    try {
      const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
      const user = sessionResult.session?.user;
      if (sessionError || !user) throw sessionError ?? new Error("Session utilisateur indisponible.");

      setUserId(user.id);
      currentUserId.current = user.id;
      currentWorkoutId.current = id;
      const key = cacheKey(user.id, id);
      currentCacheKey.current = key;
      const { data: workoutInfo } = await supabase.from("workouts").select("name").eq("id", id).maybeSingle();
      const loadedWorkoutName = workoutInfo?.name ?? "";
      setWorkoutName(loadedWorkoutName);
      attachWorkout(user.id, id, loadedWorkoutName || "Séance en cours");
      const draft = readDraft(key);
      const hasLocalDraft = Boolean(draft && draft.userId === user.id && draft.workoutId === id);
      const useCachedDraft = hasLocalDraft && (draft?.dirty === true || !navigator.onLine);

      if (useCachedDraft && draft) {
        revision.current = draft.revision;
        currentActiveWorkoutId.current = draft.activeWorkoutId;
        latestExercises.current = draft.exercises;
        setExercises(draft.exercises);
        setSyncStatus(navigator.onLine ? "pending" : "offline");
        setExpandedExerciseId(draft.exercises.find((item) => !item.done)?.id ?? draft.exercises[0]?.id ?? null);
      }

      if (!navigator.onLine && useCachedDraft) return;

      const { data: activeWorkout, error: activeWorkoutError } = await supabase
        .from("active_workout")
        .select("id, started_at")
        .eq("workout_id", id)
        .eq("user_id", user.id)
        .maybeSingle();

      if (activeWorkoutError) {
        if (useCachedDraft) return;
        throw activeWorkoutError;
      }

      const activeId = activeWorkout?.id ?? (useCachedDraft ? draft?.activeWorkoutId ?? null : null);
      currentActiveWorkoutId.current = activeId;
      if (activeWorkout?.started_at) startedAt.current = activeWorkout.started_at;

      const { data: activeRows, error: activeRowsError } = await supabase
        .from("active_workout_exercises")
        .select("*")
        .eq("workout_id", id)
        .order("order");

      if (activeRowsError) {
        if (useCachedDraft) return;
        throw activeRowsError;
      }

      const activeItems = (activeRows ?? []) as unknown as SupabaseActiveExercise[];
      const { data: plannedRows, error: plannedRowsError } = await supabase
        .from("workout_exercises")
        .select("*")
        .eq("workout_id", id)
        .order("order", { ascending: true });
      if (plannedRowsError) throw plannedRowsError;

      const fullExercises = await Promise.all(
        activeItems.map(async (item) => {
          const exerciseResult = await supabase.from("exercises").select("*").eq("id", item.exercise_id).maybeSingle();

          if (exerciseResult.error) throw exerciseResult.error;
          const candidates = (plannedRows ?? []).filter((row) => row.exercise_id === item.exercise_id);
          const workoutExercise = candidates.find((row) => Number(row.order ?? row.order_index) === Number(item.order)) ?? candidates[0] ?? null;
          return normalizeExercise(
            item,
            id,
            exerciseResult.data as ExerciseInfo | null,
            workoutExercise as WorkoutExerciseInfo | null,
          );
        }),
      );

      let visibleExercises = fullExercises;
      if (useCachedDraft && draft) {
        const localById = new Map<string, ActiveExercise>(draft.exercises.map((item) => [item.id, item]));
        const merged = fullExercises.map((item) => {
          const local = localById.get(item.id);
          if (!local) return item;
          return { ...item, ...local, exercise: item.exercise, workoutExercise: item.workoutExercise };
        });
        const remoteIds = new Set(fullExercises.map((item) => item.id));
        visibleExercises = [...merged, ...draft.exercises.filter((item) => !remoteIds.has(item.id))];
      }

      latestExercises.current = visibleExercises;
      setExercises(visibleExercises);
      setExpandedExerciseId(visibleExercises.find((item) => !item.done)?.id ?? visibleExercises[0]?.id ?? null);
      if (!draft?.dirty) setSyncStatus("saved");
    } catch (error) {
      console.error("Erreur récupération exercices actifs :", error);
      if (latestExercises.current.length > 0) {
        setSyncStatus(navigator.onLine ? "pending" : "offline");
      } else {
        setErrorMessage("Impossible de charger cette séance. Vérifie ta connexion puis réessaie.");
        setSyncStatus(navigator.onLine ? "error" : "offline");
      }
    } finally {
      setLoading(false);
    }
  }, [attachWorkout, id]);

  useEffect(() => {
    // This route effect owns the loading and error state for its remote reads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadExercises();
  }, [loadExercises]);

  function makeDraft(items: ActiveExercise[], nextRevision: number, dirty: boolean): SessionDraft | null {
    const currentUser = currentUserId.current;
    const workoutId = currentWorkoutId.current;
    if (!currentUser || !workoutId) return null;

    return {
      userId: currentUser,
      workoutId,
      activeWorkoutId: currentActiveWorkoutId.current,
      updatedAt: new Date().toISOString(),
      revision: nextRevision,
      dirty,
      exercises: items,
    };
  }

  async function syncDraft(draft: SessionDraft): Promise<boolean> {
    if (!navigator.onLine) {
      setSyncStatus("offline");
      return false;
    }

    let succeeded = false;
    saveQueue.current = saveQueue.current
      .catch(() => undefined)
      .then(async () => {
        if (draft.revision !== revision.current) return;
        setSyncStatus("saving");

        for (const item of draft.exercises) {
          const { data, error } = await supabase
            .from("active_workout_exercises")
            .update({ done: item.done, sets: item.sets, comment: item.comment ?? "" })
            .eq("id", item.id)
            .select("id")
            .maybeSingle();
          if (error) throw error;
          if (!data) throw new Error("Une série active n’a pas été retrouvée côté serveur.");
        }

        if (draft.activeWorkoutId) {
          const { data, error } = await supabase
            .from("active_workout")
            .update({ updated_at: new Date().toISOString() })
            .eq("id", draft.activeWorkoutId)
            .select("id")
            .maybeSingle();
          if (error) throw error;
          if (!data) throw new Error("La séance active n’a pas été retrouvée côté serveur.");
        }

        if (draft.revision === revision.current) {
          const key = currentCacheKey.current;
          const localDraft = key ? readDraft(key) : null;
          if (key && localDraft?.revision === draft.revision) {
            localStorage.setItem(key, JSON.stringify({ ...localDraft, dirty: false }));
          }
          setSyncStatus("saved");
          setErrorMessage(null);
          retryDelay.current = 1000;
          if (retryTimer.current !== null) {
            window.clearTimeout(retryTimer.current);
            retryTimer.current = null;
          }
          succeeded = true;
        }
      })
      .catch((error) => {
        console.error("Synchronisation de la séance impossible :", error);
        if (draft.revision === revision.current) {
          setSyncStatus(navigator.onLine ? "pending" : "offline");
          setErrorMessage("Tes changements sont gardés sur cet appareil et seront renvoyés dès que la connexion revient.");
          if (navigator.onLine && retryTimer.current === null) {
            const delay = retryDelay.current;
            retryDelay.current = Math.min(retryDelay.current * 2, 30_000);
            retryTimer.current = window.setTimeout(() => {
              retryTimer.current = null;
              const latestDraft = makeDraft(latestExercises.current, revision.current, true);
              if (latestDraft) void syncDraft(latestDraft);
            }, delay);
          }
        }
      });

    await saveQueue.current;
    return succeeded;
  }

  function commitExercises(next: ActiveExercise[]) {
    latestExercises.current = next;
    setExercises(next);
    setErrorMessage(null);

    const nextRevision = revision.current + 1;
    revision.current = nextRevision;
    retryDelay.current = 1000;
    if (retryTimer.current !== null) {
      window.clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
    const draft = makeDraft(next, nextRevision, true);
    if (!draft) return;

    try {
      if (currentCacheKey.current) localStorage.setItem(currentCacheKey.current, JSON.stringify(draft));
      setSyncStatus(navigator.onLine ? "saving" : "offline");
    } catch (error) {
      console.error("Brouillon local indisponible :", error);
      setSyncStatus("error");
      setErrorMessage("Le stockage local est indisponible. Garde la page ouverte jusqu’à la synchronisation.");
    }

    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void syncDraft(draft);
      saveTimer.current = null;
    }, 650);
  }

  function updateSet(exerciseId: string, setIndex: number, field: "weight" | "reps" | "durationSeconds", value: string) {
    const current = latestExercises.current.find((item) => item.id === exerciseId);
    if (!current) return;

    const sets = current.sets.map((set, index) =>
      index === setIndex ? { ...set, [field]: value } : set,
    );
    commitExercises(latestExercises.current.map((item) => (item.id === exerciseId ? { ...item, sets } : item)));
  }

  function startRestTimer(seconds: number, exerciseId: string, nextDuration?: NextDurationTimer) {
    const exerciseName = latestExercises.current.find((item) => item.id === exerciseId)?.exercise?.name ?? "Exercice";
    setRestTimer(seconds, exerciseId, exerciseName, nextDuration);
  }

  function startDurationTimer(exerciseId: string, setIndex: number, seconds: number, startImmediately = true) {
    const exercise = latestExercises.current.find((item) => item.id === exerciseId);
    const set = exercise?.sets[setIndex];
    const exerciseName = exercise?.exercise?.name ?? "Exercice";
    const roundLabel = set?.durationRounds && set.durationRounds > 1 ? ` · tour ${set.durationRound ?? 1}/${set.durationRounds}` : "";
    const phaseTitle = `${set?.durationGroup ?? "Phase"} · ${set?.durationLabel ?? "Maintien"}${roundLabel}`;
    setDurationTimer(exerciseId, setIndex, seconds, exerciseName, phaseTitle, startImmediately);
  }

  function validateSet(exerciseId: string, setIndex: number, durationOverride?: number, startRest = true) {
    const current = latestExercises.current.find((item) => item.id === exerciseId);
    const selectedSet = current?.sets[setIndex];
    if (!current || !selectedSet) return;

    const weight = Number(selectedSet.weight);
    const durationPlan = getDurationPlan(current.workoutExercise?.duration_plan, current.workoutExercise?.reps, current.workoutExercise?.sets);
    const isDurationExercise = durationPlan.length > 0;
    const reps = Number(selectedSet.reps);
    const durationSeconds = Number(durationOverride ?? selectedSet.durationSeconds);
    if (!Number.isFinite(weight) || weight < 0 || (isDurationExercise ? !Number.isFinite(durationSeconds) || durationSeconds < 1 : !Number.isFinite(reps) || reps < 1)) {
      setSetError({ exerciseId, message: isDurationExercise ? "Renseigne une durée d’au moins une seconde." : "Renseigne une charge et au moins une répétition." });
      return;
    }

    const sets = current.sets.map((set, index) =>
      index === setIndex
        ? { ...set, weight, ...(isDurationExercise ? { durationSeconds, reps: 0 } : { reps }), completed: true }
        : { ...set },
    );
    const range = targetRepRange(current.workoutExercise?.reps);

    // A validated set in the programmed rep range carries its load forward to the remaining sets.
    // Sets above or below the target range never raise the following loads automatically.
    if (!isDurationExercise && range && reps >= range.min && reps <= range.max) {
      for (let index = setIndex + 1; index < sets.length; index += 1) {
        if (!sets[index].completed) sets[index] = { ...sets[index], weight };
      }
    }

    const done = sets.length > 0 && sets.every((set) => set.completed);
    const next = latestExercises.current.map((item) =>
      item.id === exerciseId ? { ...item, sets, done } : item,
    );
    setSetError(null);
    commitExercises(next);

    if (isDurationExercise) {
      const nextIndex = sets.findIndex((set, index) => index > setIndex && !set.completed);
      if (nextIndex >= 0) {
        const nextDuration = Number(sets[nextIndex].durationSeconds) || 1;
        const nextSet = sets[nextIndex];
        const restSeconds = Number(current.workoutExercise?.rest_seconds ?? 90);
        const roundBoundary = nextSet.durationGroup === selectedSet.durationGroup && nextSet.durationRound !== selectedSet.durationRound;
        if (roundBoundary && restSeconds > 0) {
          const nextTitle = `${nextSet.durationGroup ?? "Phase"} · ${nextSet.durationLabel ?? "Maintien"}${nextSet.durationRounds && nextSet.durationRounds > 1 ? ` · tour ${nextSet.durationRound ?? 1}/${nextSet.durationRounds}` : ""}`;
          startRestTimer(restSeconds, exerciseId, { exerciseId, setIndex: nextIndex, seconds: nextDuration, title: `${current.exercise?.name ?? "Exercice"} · ${nextTitle}` });
        } else {
          startDurationTimer(exerciseId, nextIndex, nextDuration, false);
        }
      } else {
        const currentIndex = latestExercises.current.findIndex((item) => item.id === exerciseId);
        const nextExercise = latestExercises.current.slice(currentIndex + 1).find((item) => !item.done);
        const restSeconds = Number(current.workoutExercise?.rest_seconds ?? 90);
        if (nextExercise) {
          const nextExercisePlan = getDurationPlan(nextExercise.workoutExercise?.duration_plan, nextExercise.workoutExercise?.reps, nextExercise.workoutExercise?.sets);
          const nextDurationIndex = nextExercise.sets.findIndex((set) => !set.completed);
          const nextDuration = nextExercisePlan.length && nextDurationIndex >= 0
            ? {
              exerciseId: nextExercise.id,
              setIndex: nextDurationIndex,
              seconds: Number(nextExercise.sets[nextDurationIndex].durationSeconds) || 1,
              title: `${nextExercise.exercise?.name ?? "Exercice"} · ${nextExercise.sets[nextDurationIndex].durationGroup ?? "Phase"} · ${nextExercise.sets[nextDurationIndex].durationLabel ?? "Maintien"}`,
            }
            : undefined;
          if (restSeconds > 0) startRestTimer(restSeconds, exerciseId, nextDuration);
          else if (nextDuration) startDurationTimer(nextDuration.exerciseId, nextDuration.setIndex, nextDuration.seconds, false);
          else resetTimer();
        } else {
          resetTimer();
        }
      }
    } else if (startRest) {
      startRestTimer(Number(current.workoutExercise?.rest_seconds ?? 90), exerciseId);
    }
  }

  validateSetRef.current = validateSet;

  useEffect(() => {
    if (loading || !sessionTimer?.completionPending || !sessionTimer.completionId || !sessionTimer.exerciseId || sessionTimer.setIndex === undefined) return;
    const { completionId, exerciseId, setIndex, completedElapsedSeconds } = sessionTimer;
    acknowledgeCompletion(completionId);
    const alreadyCompleted = latestExercises.current.find((item) => item.id === exerciseId)?.sets[setIndex]?.completed;
    if (!alreadyCompleted) validateSetRef.current(exerciseId, setIndex, completedElapsedSeconds, false);
  }, [acknowledgeCompletion, loading, sessionTimer?.completionId, sessionTimer?.completionPending, sessionTimer?.completedElapsedSeconds, sessionTimer?.exerciseId, sessionTimer?.setIndex]);

  function reopenSet(exerciseId: string, setIndex: number) {
    if (sessionTimer?.exerciseId === exerciseId && (sessionTimer.setIndex === undefined || sessionTimer.setIndex === setIndex)) resetTimer();
    const next = latestExercises.current.map((item) => {
      if (item.id !== exerciseId) return item;
      const sets = item.sets.map((set, index) => index === setIndex ? { ...set, completed: false } : set);
      return { ...item, sets, done: sets.length > 0 && sets.every((set) => set.completed) };
    });
    commitExercises(next);
  }

  async function saveCurrentState() {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }

    const draft = makeDraft(latestExercises.current, revision.current, true);
    if (!draft) return false;
    try {
      if (currentCacheKey.current) localStorage.setItem(currentCacheKey.current, JSON.stringify(draft));
    } catch (error) {
      console.error("Impossible de sauvegarder le brouillon local :", error);
    }
    return syncDraft(draft);
  }

  // The listener uses stable refs so it only needs to be registered once.
  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    function onOnline() {
      if (retryTimer.current !== null) {
        window.clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
      retryDelay.current = 1000;
      const key = currentCacheKey.current;
      const draft = key ? readDraft(key) : null;
      if (!draft?.dirty) {
        setSyncStatus("saved");
        return;
      }
      revision.current = Math.max(revision.current, draft.revision);
      void syncDraft(draft);
    }

    function onOffline() {
      if (readDraft(currentCacheKey.current ?? "")?.dirty) setSyncStatus("offline");
    }

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      if (retryTimer.current !== null) window.clearTimeout(retryTimer.current);
    };
  }, []);
  /* eslint-enable react-hooks/exhaustive-deps */

  async function checkRecord(item: ActiveExercise) {
    if (getDurationPlan(item.workoutExercise?.duration_plan, item.workoutExercise?.reps, item.workoutExercise?.sets).length > 0) return;
    const completedSets = item.sets.filter((set) => set.completed);
    if (completedSets.length === 0) return;

    const { data: rawRecordData, error: recordError } = await supabase
      .from("records")
      .select("*")
      .eq("exercise_id", item.exercise_id)
      .eq("user_id", userId)
      .maybeSingle();

    if (recordError) {
      console.error("Erreur lecture record :", recordError);
      return;
    }

    const recordData = rawRecordData as ExerciseRecordInfo | null;
    const bestSet = completedSets.reduce((best, current) =>
      Number(current.weight) * Number(current.reps) > Number(best.weight) * Number(best.reps)
        ? current
        : best,
    );
    const multiplier = Number(item.workoutExercise?.volume_multiplier) === 2 ? 2 : 1;
    const volume = Number(bestSet.weight) * Number(bestSet.reps) * multiplier;

    if (!recordData) {
      const { error } = await supabase.from("records").insert({
        user_id: userId,
        exercise_id: item.exercise_id,
        max_weight: Number(bestSet.weight),
        max_reps: Number(bestSet.reps),
        max_volume: volume,
        date: new Date().toISOString(),
      });
      if (error) console.error("Erreur création record :", error);
      return;
    }

    if (
      Number(bestSet.weight) > Number(recordData.max_weight) ||
      Number(bestSet.reps) > Number(recordData.max_reps) ||
      volume > Number(recordData.max_volume)
    ) {
      const { error } = await supabase
        .from("records")
        .update({
          max_weight: Math.max(Number(recordData.max_weight), Number(bestSet.weight)),
          max_reps: Math.max(Number(recordData.max_reps), Number(bestSet.reps)),
          max_volume: Math.max(Number(recordData.max_volume), volume),
          date: new Date().toISOString(),
        })
        .eq("id", recordData.id);
      if (error) console.error("Erreur mise à jour record :", error);
    }
  }

  async function finishWorkout() {
    if (!id || finishing) return;
    if (exercises.length === 0 || exercises.some((exercise) => !exercise.done)) {
      setErrorMessage("Valide chaque série ou phase chronométrée pour terminer les exercices de ta séance.");
      return;
    }
    if (!navigator.onLine) {
      setSyncStatus("offline");
      setErrorMessage("Tes séries sont gardées sur cet appareil. Reconnecte-toi pour enregistrer la séance dans ton historique.");
      return;
    }

    setFinishing(true);
    setErrorMessage(null);

    try {
      const synced = await saveCurrentState();
      if (!synced) throw new Error("La synchronisation n’est pas terminée. Réessaie dans un instant.");

      const now = new Date().toISOString();
      const volume = exercises.reduce(
        (total, item) => getDurationPlan(item.workoutExercise?.duration_plan, item.workoutExercise?.reps, item.workoutExercise?.sets).length > 0
          ? total
          : total + item.sets.reduce((subtotal, set) => subtotal + Number(set.weight) * Number(set.reps) * (Number(item.workoutExercise?.volume_multiplier) === 2 ? 2 : 1), 0),
        0,
      );

      const { data: session, error: sessionError } = await supabase
        .from("workout_sessions")
        .insert({
          user_id: userId,
          workout_id: id,
          started_at: startedAt.current,
          finished_at: now,
          volume,
          completed_exercises: exercises.length,
        })
        .select()
        .single();

      if (sessionError) throw sessionError;

      const performedSets = exercises.flatMap((item) =>
        item.sets.flatMap((set, index) => set.completed ? (() => {
          const durationExercise = getDurationPlan(item.workoutExercise?.duration_plan, item.workoutExercise?.reps, item.workoutExercise?.sets).length > 0;
          return [{
          session_id: session.id,
          exercise_id: item.exercise_id,
          weight: durationExercise ? 0 : Number(set.weight),
          reps: durationExercise ? null : Number(set.reps),
          duration_seconds: durationExercise ? Number(set.durationSeconds) : null,
          duration_label: durationExercise ? `${set.durationGroup ?? "Bloc"} · ${set.durationLabel ?? "Phase"}${set.durationRounds && set.durationRounds > 1 ? ` · ${set.durationRound ?? 1}/${set.durationRounds}` : ""}` : null,
          volume_multiplier: durationExercise ? 1 : Number(item.workoutExercise?.volume_multiplier) === 2 ? 2 : 1,
          set_number: index + 1,
          }];
        })() : []),
      );

      if (performedSets.length > 0) {
        const { error: performedError } = await supabase.from("performed_sets").insert(performedSets);
        if (performedError) {
          await supabase.from("workout_sessions").delete().eq("id", session.id);
          throw performedError;
        }
      }

      for (const item of exercises) {
        const durationExercise = getDurationPlan(item.workoutExercise?.duration_plan, item.workoutExercise?.reps, item.workoutExercise?.sets).length > 0;
        if (durationExercise) continue;
        const bestWeight = getBestWeight(item.sets);
        const oldWeight = Number(item.workoutExercise?.weight ?? 0);

        if (bestWeight > oldWeight) {
          const { error: historyError } = await supabase.from("weight_history").insert({
            user_id: userId,
            exercise_id: item.exercise_id,
            old_weight: oldWeight,
            new_weight: bestWeight,
            date: now,
          });
          if (historyError) console.error("Erreur historique des charges :", historyError);

          if (item.workoutExercise?.id) {
            const { error: workoutExerciseError } = await supabase
              .from("workout_exercises")
              .update({ weight: bestWeight })
              .eq("id", item.workoutExercise.id);
            if (workoutExerciseError) console.error("Erreur mise à jour charge cible :", workoutExerciseError);
          }
        }

        await checkRecord(item);
      }

      const { error: cleanupError } = await supabase
        .from("active_workout_exercises")
        .delete()
        .eq("workout_id", id);
      if (cleanupError) console.error("Erreur nettoyage séance active :", cleanupError);

      if (currentActiveWorkoutId.current) {
        const { error } = await supabase
          .from("active_workout")
          .delete()
          .eq("id", currentActiveWorkoutId.current);
        if (error) console.error("Erreur suppression séance active :", error);
      }

      if (currentCacheKey.current) localStorage.removeItem(currentCacheKey.current);
      clearWorkout(id);
      navigate(`/workout-history/${session.id}`);
    } catch (error: unknown) {
      console.error("Erreur de fin de séance :", error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "La séance n’a pas pu être enregistrée. Tes séries restent disponibles pour réessayer.",
      );
      setSyncStatus(navigator.onLine ? "pending" : "offline");
    } finally {
      setFinishing(false);
    }
  }

  async function abandonWorkout() {
    if (!id || !userId || cancelling) return;

    // Guard the action itself as well as the disabled UI: once a set is
    // validated, the workout must be completed instead of cancelled.
    const hasValidatedSet = latestExercises.current.some((exercise) =>
      exercise.sets.some((set) => set.completed),
    );
    if (hasValidatedSet) return;

    const confirmed = window.confirm(
      "Annuler cette séance en cours ? Les séries saisies seront supprimées et la séance ne sera pas ajoutée à l’historique.",
    );
    if (!confirmed) return;

    setCancelling(true);
    setErrorMessage(null);
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (retryTimer.current !== null) {
      window.clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }

    // Invalidate queued autosaves, then wait for an in-flight request before deleting server rows.
    revision.current += 1;
    try {
      await saveQueue.current.catch(() => undefined);
      const removedOnline = await cancelActiveWorkout(userId, id);
      if (currentCacheKey.current) {
        try {
          localStorage.removeItem(currentCacheKey.current);
        } catch (error) {
          console.warn("Impossible de supprimer le brouillon local :", error);
        }
      }
      latestExercises.current = [];
      setExercises([]);
      clearWorkout(id);
      if (!removedOnline) {
        console.info("La suppression de la séance sera retentée dès le retour en ligne.");
      }
      navigate("/");
    } catch (error) {
      console.error("Erreur annulation séance :", error);
      setErrorMessage("La séance n’a pas pu être annulée. Réessaie quand la connexion sera rétablie.");
      setCancelling(false);
    }
  }

  if (loading) return <div className="text-neutral-400">Chargement de ta séance…</div>;

  const totalSets = exercises.reduce((total, item) => total + item.sets.length, 0);
  const completedSets = exercises.reduce((total, item) => total + item.sets.filter((set) => set.completed).length, 0);
  const totalDurationPhases = exercises.reduce((total, item) => total + item.sets.filter((set) => Number(set.durationSeconds) > 0).length, 0);
  const completedDurationPhases = exercises.reduce((total, item) => total + item.sets.filter((set) => Number(set.durationSeconds) > 0 && set.completed).length, 0);
  const totalRepSets = totalSets - totalDurationPhases;
  const completedRepSets = completedSets - completedDurationPhases;
  const progressLabel = [
    totalRepSets > 0 ? `${completedRepSets} / ${totalRepSets} séries` : "",
    totalDurationPhases > 0 ? `${completedDurationPhases} / ${totalDurationPhases} phases` : "",
  ].filter(Boolean).join(" · ");
  const completedExercises = exercises.filter((item) => item.done).length;
  const allDone = exercises.length > 0 && completedExercises === exercises.length;
  const progress = totalSets > 0 ? Math.round((completedSets / totalSets) * 100) : 0;
  const SyncIcon = syncStatus === "saved"
    ? CheckCircle2
    : syncStatus === "saving"
      ? LoaderCircle
      : syncStatus === "offline"
        ? CloudOff
        : Cloud;
  const syncLabel = {
    saved: "Enregistré",
    saving: "Enregistrement",
    pending: "À synchroniser",
    offline: "Hors ligne",
    error: "À vérifier",
  }[syncStatus];

  return (
    <div>
      <button
        type="button"
        onClick={() => navigate("/")}
        className="page-back-control mb-5 rounded-2xl bg-neutral-800 px-4 py-3 font-semibold"
      >
        ← Retour à l’accueil
      </button>
      <header className="session-header">
        <div>
          <h1>{workoutName || "Séance en cours"}</h1>
        </div>
        <div className={`sync-indicator is-${syncStatus}`} aria-live="polite">
          <SyncIcon size={15} className={syncStatus === "saving" ? "animate-spin" : ""} aria-hidden="true" />
          <span>{syncLabel}</span>
        </div>
      </header>

      <button
        type="button"
        onClick={() => void abandonWorkout()}
        disabled={finishing || cancelling || completedSets > 0}
        className="mt-4 text-sm font-semibold text-neutral-400 underline decoration-neutral-600 underline-offset-4 disabled:opacity-50"
        aria-describedby={completedSets > 0 ? "cancel-workout-hint" : undefined}
      >
        {cancelling ? "Annulation de la séance…" : completedSets > 0 ? "Annulation indisponible" : "Annuler cette séance"}
      </button>
      {completedSets > 0 && (
        <p id="cancel-workout-hint" className="mt-2 text-xs text-neutral-500">
          Une série ou une phase a déjà été validée. Termine la séance pour conserver tes résultats.
        </p>
      )}

      <section className="session-summary" aria-label="Progression de la séance">
        <div className="session-summary-top">
          <strong>{completedExercises}<span> / {exercises.length}</span></strong>
          <span>{progressLabel || `${completedSets} / ${totalSets} séries`}</span>
        </div>
        <div className="session-progress-track" role="progressbar" aria-label="Étapes validées" aria-valuenow={completedSets} aria-valuemin={0} aria-valuemax={totalSets}>
          <div className="session-progress-fill" style={{ width: `${progress}%` }} />
        </div>
        {allDone && <p className="session-summary-caption">Tout est prêt. Tu peux terminer la séance.</p>}
      </section>

      {errorMessage && <p role="alert" className="mt-4 rounded-2xl border border-red-400/20 bg-red-400/5 p-4 text-sm text-red-400">{errorMessage}</p>}

      {exercises.length === 0 && !errorMessage && (
        <p className="mt-6 rounded-2xl bg-neutral-900 p-5 text-sm text-neutral-400">Aucun exercice n’est associé à cette séance.</p>
      )}

      <div className="active-exercise-list">
        {exercises.map((item, index) => {
          const expanded = expandedExerciseId === item.id;
          const repRange = item.workoutExercise?.reps;
          const range = targetRepRange(repRange);
          const durationPlan = getDurationPlan(item.workoutExercise?.duration_plan, repRange, item.workoutExercise?.sets);
          const durationExercise = durationPlan.length > 0;
          const durationText = durationExercise
            ? `${item.sets.length} phases · ${formatDuration(durationPlan.reduce((sum, group) => sum + group.repetitions * group.stages.reduce((groupSum, stage) => groupSum + stage.durationSeconds, 0), 0))}`
            : `${item.sets.length} séries · ${range ? (range.min === range.max ? `${range.max} reps` : `${range.min}–${range.max} reps`) : `${repRange ?? "répétitions libres"} reps`} · ${item.workoutExercise?.weight ?? 0} kg`;

          return (
            <section key={item.id} className={`active-exercise-card${item.done ? " is-complete" : ""}`}>
              <button
                type="button"
                className="exercise-heading"
                onClick={() => setExpandedExerciseId(expanded ? null : item.id)}
                aria-expanded={expanded}
              >
                <span className="exercise-title-wrap">
                  <span className="exercise-index">{item.done ? <Check size={18} aria-hidden="true" /> : String(index + 1).padStart(2, "0")}</span>
                  <span>
                    <span className="exercise-name">{item.exercise?.name ?? "Exercice"}</span>
                    <span className="exercise-meta">{durationText}</span>
                  </span>
                </span>
                <span className="exercise-state">
                  {item.done ? <><CheckCircle2 size={17} aria-hidden="true" /> Terminé</> : <>{item.sets.filter((set) => set.completed).length}/{item.sets.length} séries</>}
                  {expanded ? <ChevronUp size={17} aria-hidden="true" /> : <ChevronDown size={17} aria-hidden="true" />}
                </span>
              </button>

              {expanded && (
                <div className="exercise-set-list">
                  {item.sets.map((set, setIndex) => (
                    <div key={setIndex} className={`set-row${set.completed ? " is-complete" : ""}`}>
                      {durationExercise ? <>
                        <span className="set-number">{String(setIndex + 1).padStart(2, "0")}</span>
                        <div className="set-field set-field--duration">
                          <label htmlFor={`duration-${item.id}-${setIndex}`}>{set.durationGroup ?? "Phase"} · {set.durationLabel ?? "Maintien"}{set.durationRounds && set.durationRounds > 1 ? ` · ${set.durationRound ?? 1}/${set.durationRounds}` : ""}</label>
                          <div className="set-field__duration-input"><input
                            id={`duration-${item.id}-${setIndex}`}
                            type="number"
                            inputMode="numeric"
                            min="1"
                            step="1"
                            value={set.durationSeconds ?? ""}
                            disabled={set.completed || (sessionTimer?.kind === "duration" && sessionTimer.exerciseId === item.id && sessionTimer.setIndex === setIndex)}
                            onChange={(event) => updateSet(item.id, setIndex, "durationSeconds", event.target.value)}
                            aria-label={`Durée de la phase ${set.durationLabel ?? setIndex + 1} de ${item.exercise?.name ?? "l’exercice"}, en secondes`}
                          /><span>sec</span></div>
                        </div>
                      </> : <>
                        <span className="set-number">Série {setIndex + 1}</span>
                        <div className="set-field">
                          <label htmlFor={`weight-${item.id}-${setIndex}`}>Poids · kg</label>
                          <input
                            id={`weight-${item.id}-${setIndex}`}
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.5"
                            value={set.weight}
                            disabled={set.completed}
                            onChange={(event) => updateSet(item.id, setIndex, "weight", event.target.value)}
                            aria-label={`Poids de la série ${setIndex + 1} de ${item.exercise?.name ?? "l’exercice"}, en kilogrammes`}
                          />
                        </div>
                        <div className="set-field">
                          <label htmlFor={`reps-${item.id}-${setIndex}`}>Répétitions</label>
                          <input
                            id={`reps-${item.id}-${setIndex}`}
                            type="number"
                            inputMode="numeric"
                            min="1"
                            step="1"
                            value={set.reps}
                            disabled={set.completed}
                            onChange={(event) => updateSet(item.id, setIndex, "reps", event.target.value)}
                            aria-label={`Répétitions de la série ${setIndex + 1} de ${item.exercise?.name ?? "l’exercice"}`}
                          />
                        </div>
                      </>}
                      {set.completed ? (
                        <button type="button" className="set-confirm-button is-ready" onClick={() => reopenSet(item.id, setIndex)} aria-label={`Corriger la série ${setIndex + 1}`}>
                          <Check size={17} aria-hidden="true" /><span>Corriger</span>
                        </button>
                      ) : durationExercise ? (
                        <button type="button" className="set-confirm-button is-ready" disabled={Boolean(sessionTimer?.completionPending) || Boolean(sessionTimer?.kind === "duration" && sessionTimer.remainingSeconds && !(sessionTimer.exerciseId === item.id && sessionTimer.setIndex === setIndex))} onClick={() => {
                          if (sessionTimer?.kind === "duration" && sessionTimer.exerciseId === item.id && sessionTimer.setIndex === setIndex) {
                            if (sessionTimer.running) stopTimer();
                            else resumeSessionTimer();
                          } else if (sessionTimer?.kind === "rest" && sessionTimer.remainingSeconds > 0) {
                            setPendingDurationStart({
                              exerciseId: item.id,
                              setIndex,
                              seconds: Number(set.durationSeconds) || 1,
                              label: `${item.exercise?.name ?? "Exercice"} · ${set.durationGroup ?? "Phase"} · ${set.durationLabel ?? "Maintien"}`,
                            });
                          } else startDurationTimer(item.id, setIndex, Number(set.durationSeconds));
                        }} aria-label={`${sessionTimer?.kind === "duration" && sessionTimer.exerciseId === item.id && sessionTimer.setIndex === setIndex ? sessionTimer.completionPending ? "Validation" : sessionTimer.running ? "Terminer" : sessionTimer.remainingSeconds === 0 || sessionTimer.remainingSeconds === sessionTimer.totalSeconds ? "Démarrer" : "Reprendre" : "Démarrer"} le chronomètre de la phase ${set.durationLabel ?? setIndex + 1}`}>
                          <Play size={16} aria-hidden="true" /><span>{sessionTimer?.kind === "duration" && sessionTimer.exerciseId === item.id && sessionTimer.setIndex === setIndex ? sessionTimer.completionPending ? "Validation…" : sessionTimer.running ? "Terminer" : sessionTimer.remainingSeconds === 0 || sessionTimer.remainingSeconds === sessionTimer.totalSeconds ? "Démarrer" : "Reprendre" : "Démarrer"}</span>
                        </button>
                      ) : (
                        <button type="button" className="set-confirm-button is-ready" onClick={() => validateSet(item.id, setIndex)} aria-label={`Valider la série ${setIndex + 1}`}>
                          <Check size={17} aria-hidden="true" /><span>Valider</span>
                        </button>
                      )}
                    </div>
                  ))}
                  {setError?.exerciseId === item.id && <p role="alert" className="set-error">{setError.message}</p>}
                  {item.done && <p className="px-2 pb-1 text-xs font-medium text-lime-300">{durationExercise ? "Protocole terminé · toutes les phases sont validées" : "Exercice terminé · toutes les séries sont validées"}</p>}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {syncStatus !== "saved" && (
        <button
          type="button"
          onClick={() => void saveCurrentState()}
          disabled={!navigator.onLine || finishing || cancelling}
          className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-neutral-800 py-3 text-sm font-semibold disabled:opacity-50"
        >
          <RefreshCw size={16} aria-hidden="true" /> Réessayer la synchronisation
        </button>
      )}

      <button
        type="button"
        onClick={() => void finishWorkout()}
        disabled={!allDone || finishing || cancelling || syncStatus !== "saved"}
        className="finish-workout-button w-full rounded-2xl bg-white py-4 font-semibold disabled:opacity-40"
      >
        {finishing ? "Enregistrement de la séance…" : allDone ? "Terminer la séance" : totalDurationPhases > 0 ? "Valide les séries et les phases" : "Valide toutes les séries"}
      </button>

      {pendingDurationStart && (
        <div className="modal-overlay" onClick={(event) => { if (event.target === event.currentTarget) setPendingDurationStart(null); }}>
          <section className="rest-skip-confirmation modal-panel" role="alertdialog" aria-modal="true" aria-labelledby="rest-skip-confirmation-title">
            <p className="rest-skip-confirmation__eyebrow">Repos en cours</p>
            <h2 id="rest-skip-confirmation-title">Le repos n’est pas terminé</h2>
            <p className="rest-skip-confirmation__message">Souhaites-tu tout de même poursuivre vers la prochaine série&nbsp;?</p>
            <p className="rest-skip-confirmation__detail">Le chrono du repos sera remplacé par celui de <strong>{pendingDurationStart.label}</strong>.</p>
            <div className="rest-skip-confirmation__actions">
              <button type="button" className="rest-skip-confirmation__cancel" onClick={() => setPendingDurationStart(null)}>Continuer le repos</button>
              <button type="button" className="rest-skip-confirmation__confirm" onClick={() => {
                startDurationTimer(pendingDurationStart.exerciseId, pendingDurationStart.setIndex, pendingDurationStart.seconds);
                setPendingDurationStart(null);
              }}>Poursuivre</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
