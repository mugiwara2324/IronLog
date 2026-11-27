import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import { useAuth } from "../auth/AuthProvider";

export type NextDurationTimer = {
  exerciseId: string;
  setIndex: number;
  seconds: number;
  title: string;
};

export type WorkoutTimer = {
  userId: string;
  workoutId: string;
  workoutName: string;
  kind: "ready" | "manual" | "rest" | "duration";
  running: boolean;
  remainingSeconds: number;
  totalSeconds: number;
  elapsedSeconds: number;
  elapsedBaseSeconds: number;
  startedAt: number | null;
  endsAt: number | null;
  exerciseId?: string;
  exerciseName?: string;
  setIndex?: number;
  phaseTitle?: string;
  nextDuration?: NextDurationTimer;
  completionPending?: boolean;
  completionId?: string;
  completedElapsedSeconds?: number;
  manualStopped?: boolean;
};

type WorkoutTimerContextValue = {
  timer: WorkoutTimer | null;
  attachWorkout: (userId: string, workoutId: string, workoutName: string) => void;
  clearWorkout: (workoutId?: string) => void;
  startManualTimer: () => void;
  startRestTimer: (seconds: number, exerciseId: string, exerciseName: string, nextDuration?: NextDurationTimer) => void;
  startDurationTimer: (exerciseId: string, setIndex: number, seconds: number, exerciseName: string, phaseTitle: string, startImmediately?: boolean) => void;
  pauseTimer: () => void;
  resumeTimer: () => void;
  restartTimer: () => void;
  setTimerSeconds: (seconds: number) => void;
  resetTimerToStart: () => void;
  stopTimer: () => void;
  resetTimer: () => void;
  acknowledgeCompletion: (completionId: string) => void;
};

const WorkoutTimerContext = createContext<WorkoutTimerContextValue | null>(null);

function storageKey(userId: string, workoutId: string) {
  return `ironlog:active-timer:${userId}:${workoutId}`;
}

function activeTimerPointerKey(userId: string) {
  return `ironlog:active-timer-current:${userId}`;
}

function makeReadyTimer(userId: string, workoutId: string, workoutName: string): WorkoutTimer {
  return {
    userId,
    workoutId,
    workoutName,
    kind: "ready",
    running: false,
    remainingSeconds: 0,
    totalSeconds: 0,
    elapsedSeconds: 0,
    elapsedBaseSeconds: 0,
    startedAt: null,
    endsAt: null,
  };
}

function readyTimer(timer: WorkoutTimer): WorkoutTimer {
  return makeReadyTimer(timer.userId, timer.workoutId, timer.workoutName);
}

function readTimer(userId: string, workoutId: string): WorkoutTimer | null {
  try {
    const raw = localStorage.getItem(storageKey(userId, workoutId));
    if (!raw) return null;
    const value = JSON.parse(raw) as WorkoutTimer;
    if (value.userId !== userId || value.workoutId !== workoutId || !["ready", "manual", "rest", "duration"].includes(value.kind)) return null;

    // Recompute a running timer from its timestamp after the app has been backgrounded.
    if (value.running && value.kind !== "manual" && value.endsAt) {
      value.remainingSeconds = Math.max(0, Math.ceil((value.endsAt - Date.now()) / 1000));
    }
    if (value.running && value.kind === "manual" && value.startedAt) {
      value.elapsedSeconds = value.elapsedBaseSeconds + Math.max(0, Math.floor((Date.now() - value.startedAt) / 1000));
    }
    return value;
  } catch {
    return null;
  }
}

function makeDurationTimer(timer: WorkoutTimer, plan: NextDurationTimer, startImmediately = true): WorkoutTimer {
  const seconds = Math.max(1, Math.round(plan.seconds));
  const now = Date.now();
  return {
    ...timer,
    kind: "duration",
    running: startImmediately,
    totalSeconds: seconds,
    remainingSeconds: seconds,
    elapsedSeconds: 0,
    elapsedBaseSeconds: 0,
    startedAt: startImmediately ? now : null,
    endsAt: startImmediately ? now + seconds * 1000 : null,
    exerciseId: plan.exerciseId,
    exerciseName: plan.title.split(" · ")[0],
    setIndex: plan.setIndex,
    phaseTitle: plan.title,
    nextDuration: undefined,
    completionPending: false,
    completionId: undefined,
    completedElapsedSeconds: undefined,
  };
}

function getRemainingSeconds(timer: WorkoutTimer, now = Date.now()) {
  return timer.running && timer.endsAt
    ? Math.max(0, Math.ceil((timer.endsAt - now) / 1000))
    : timer.remainingSeconds;
}

export function WorkoutTimerProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const [timer, setTimer] = useState<WorkoutTimer | null>(null);

  useEffect(() => {
    if (authLoading) return;
    // Restore the persisted session clock when the authenticated user becomes available.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTimer((current) => {
      if (current?.userId === user?.id) return current;
      if (!user?.id) return null;
      try {
        const workoutId = localStorage.getItem(activeTimerPointerKey(user.id));
        return workoutId ? readTimer(user.id, workoutId) : null;
      } catch {
        return null;
      }
    });
  }, [authLoading, user?.id]);

  useEffect(() => {
    if (!timer) return;
    try {
      localStorage.setItem(storageKey(timer.userId, timer.workoutId), JSON.stringify(timer));
    } catch (error) {
      console.warn("Le chrono ne peut pas être sauvegardé localement :", error);
    }
  }, [timer]);

  useEffect(() => {
    if (!timer?.running) return;
    const snapshot = timer;
    const interval = window.setInterval(() => {
      const now = Date.now();
      setTimer((current) => {
        if (!current || current.userId !== snapshot.userId || current.workoutId !== snapshot.workoutId || !current.running || current.kind !== snapshot.kind || current.startedAt !== snapshot.startedAt || current.endsAt !== snapshot.endsAt) return current;

        if (current.kind === "manual") {
          const elapsedSeconds = current.elapsedBaseSeconds + Math.max(0, Math.floor((now - (current.startedAt ?? now)) / 1000));
          return elapsedSeconds === current.elapsedSeconds ? current : { ...current, elapsedSeconds };
        }

        const remainingSeconds = getRemainingSeconds(current, now);
        if (remainingSeconds > 0) return remainingSeconds === current.remainingSeconds ? current : { ...current, remainingSeconds };

        if (current.kind === "rest" && current.nextDuration) return makeDurationTimer(current, current.nextDuration, false);
        if (current.kind === "rest") return { ...current, running: false, remainingSeconds: 0, startedAt: null, endsAt: null };
        if (current.kind === "duration") {
          const completionId = current.completionId ?? `${current.workoutId}:${current.exerciseId}:${current.setIndex}:${current.startedAt}`;
          return {
            ...current,
            running: false,
            remainingSeconds: 0,
            endsAt: null,
            completionPending: true,
            completionId,
            completedElapsedSeconds: current.totalSeconds,
          };
        }
        return readyTimer(current);
      });
    }, 250);
    return () => window.clearInterval(interval);
  }, [timer?.userId, timer?.workoutId, timer?.kind, timer?.running, timer?.startedAt, timer?.endsAt]);

  const attachWorkout = useCallback((userId: string, workoutId: string, workoutName: string) => {
    try { localStorage.setItem(activeTimerPointerKey(userId), workoutId); } catch { /* cache facultatif */ }
    setTimer((current) => {
      if (current?.userId === userId && current.workoutId === workoutId) {
        return current.workoutName === workoutName ? current : { ...current, workoutName };
      }
      const saved = readTimer(userId, workoutId);
      return saved ? { ...saved, workoutName } : makeReadyTimer(userId, workoutId, workoutName);
    });
  }, []);

  const clearWorkout = useCallback((workoutId?: string) => {
    setTimer((current) => {
      const userId = current?.userId ?? user?.id;
      if (!userId) return null;
      let activeWorkoutId: string | null = current?.workoutId ?? null;
      try {
        activeWorkoutId = activeWorkoutId ?? localStorage.getItem(activeTimerPointerKey(userId));
        if (workoutId && activeWorkoutId && activeWorkoutId !== workoutId) return current;
        if (activeWorkoutId) localStorage.removeItem(storageKey(userId, activeWorkoutId));
        const pointer = localStorage.getItem(activeTimerPointerKey(userId));
        if (!workoutId || pointer === workoutId) localStorage.removeItem(activeTimerPointerKey(userId));
      } catch { /* cache facultatif */ }
      if (workoutId && current && current.workoutId !== workoutId) return current;
      return null;
    });
  }, [user?.id]);

  const startManualTimer = useCallback(() => {
    setTimer((current) => {
      if (!current || current.kind !== "ready") return current;
      const now = Date.now();
      return { ...current, kind: "manual", running: true, startedAt: now, elapsedBaseSeconds: 0, elapsedSeconds: 0, manualStopped: false };
    });
  }, []);

  const startRestTimer = useCallback((seconds: number, exerciseId: string, exerciseName: string, nextDuration?: NextDurationTimer) => {
    const duration = Math.max(0, Math.round(seconds));
    setTimer((current) => {
      if (!current) return current;
      if (!duration) return readyTimer(current);
      return {
        ...current,
        kind: "rest",
        running: false,
        totalSeconds: duration,
        remainingSeconds: duration,
        elapsedSeconds: 0,
        elapsedBaseSeconds: 0,
        startedAt: null,
        endsAt: null,
        exerciseId,
        exerciseName,
        setIndex: undefined,
        phaseTitle: undefined,
        nextDuration,
        completionPending: false,
        completionId: undefined,
        completedElapsedSeconds: undefined,
      };
    });
  }, []);

  const startDurationTimer = useCallback((exerciseId: string, setIndex: number, seconds: number, exerciseName: string, phaseTitle: string, startImmediately = true) => {
    const duration = Math.max(1, Math.round(seconds));
    setTimer((current) => {
      if (!current) return current;
      return makeDurationTimer(current, { exerciseId, setIndex, seconds: duration, title: `${exerciseName} · ${phaseTitle}` }, startImmediately);
    });
  }, []);

  const pauseTimer = useCallback(() => {
    setTimer((current) => {
      if (!current?.running) return current;
      if (current.kind === "manual") {
        const elapsedSeconds = current.elapsedBaseSeconds + Math.max(0, Math.floor((Date.now() - (current.startedAt ?? Date.now())) / 1000));
        return { ...current, running: false, startedAt: null, elapsedBaseSeconds: elapsedSeconds, elapsedSeconds, manualStopped: false };
      }
      return { ...current, remainingSeconds: getRemainingSeconds(current), running: false, startedAt: null, endsAt: null };
    });
  }, []);

  const resumeTimer = useCallback(() => {
    setTimer((current) => {
      if (!current || current.running || current.completionPending) return current;
      const now = Date.now();
      if (current.kind === "manual") return { ...current, running: true, startedAt: now, elapsedBaseSeconds: current.elapsedSeconds, manualStopped: false };
      if (current.kind === "rest" || current.kind === "duration") {
        const remainingSeconds = current.remainingSeconds > 0 ? current.remainingSeconds : current.totalSeconds;
        if (remainingSeconds <= 0) return current;
        return { ...current, remainingSeconds, running: true, startedAt: now, endsAt: now + remainingSeconds * 1000 };
      }
      return current;
    });
  }, []);

  const restartTimer = useCallback(() => {
    setTimer((current) => {
      if (!current || current.kind === "ready" || current.completionPending) return current;
      const now = Date.now();
      const shouldRun = current.running;
      if (current.kind === "manual") {
        return {
          ...current,
          running: shouldRun,
          startedAt: shouldRun ? now : null,
          elapsedBaseSeconds: 0,
          elapsedSeconds: 0,
          manualStopped: false,
        };
      }
      return {
        ...current,
        remainingSeconds: current.totalSeconds,
        running: shouldRun,
        startedAt: shouldRun ? now : null,
        endsAt: shouldRun ? now + current.totalSeconds * 1000 : null,
        completionPending: false,
        completionId: undefined,
        completedElapsedSeconds: undefined,
      };
    });
  }, []);

  const setTimerSeconds = useCallback((seconds: number) => {
    const value = Math.max(0, Math.round(seconds));
    setTimer((current) => {
      if (!current || current.kind === "ready" || current.completionPending) return current;
      const now = Date.now();
      if (current.kind === "manual") {
        return {
          ...current,
          elapsedSeconds: value,
          elapsedBaseSeconds: value,
          startedAt: current.running ? now : null,
          manualStopped: false,
        };
      }

      const duration = value;
      const shouldRun = current.running && duration > 0;
      return {
        ...current,
        totalSeconds: duration,
        remainingSeconds: duration,
        running: shouldRun,
        startedAt: shouldRun ? now : null,
        endsAt: shouldRun ? now + duration * 1000 : null,
      };
    });
  }, []);

  const stopTimer = useCallback(() => {
    setTimer((current) => {
      if (!current || current.kind === "ready") return current;
      if (current.kind === "rest" && current.nextDuration) return makeDurationTimer(current, current.nextDuration, false);
      if (current.kind === "duration") {
        if (current.completionPending) return current;
        const elapsedSeconds = Math.max(1, current.totalSeconds - getRemainingSeconds(current));
        return {
          ...current,
          running: false,
          remainingSeconds: 0,
          startedAt: null,
          endsAt: null,
          completionPending: true,
          completionId: `${current.workoutId}:${current.exerciseId}:${current.setIndex}:${Date.now()}`,
          completedElapsedSeconds: elapsedSeconds,
        };
      }
      if (current.kind === "manual") {
        const elapsedSeconds = current.running
          ? current.elapsedBaseSeconds + Math.max(0, Math.floor((Date.now() - (current.startedAt ?? Date.now())) / 1000))
          : current.elapsedSeconds;
        return { ...current, running: false, startedAt: null, elapsedBaseSeconds: elapsedSeconds, elapsedSeconds, manualStopped: true };
      }
      return readyTimer(current);
    });
  }, []);

  const resetTimer = useCallback(() => {
    setTimer((current) => current ? readyTimer(current) : current);
  }, []);

  const resetTimerToStart = useCallback(() => {
    setTimer((current) => {
      if (!current || current.kind === "ready") return current;
      if (current.kind === "manual") {
        return {
          ...current,
          running: false,
          startedAt: null,
          elapsedBaseSeconds: 0,
          elapsedSeconds: 0,
          manualStopped: true,
        };
      }
      return {
        ...current,
        running: false,
        remainingSeconds: 0,
        elapsedSeconds: 0,
        elapsedBaseSeconds: 0,
        startedAt: null,
        endsAt: null,
        completionPending: false,
        completionId: undefined,
        completedElapsedSeconds: undefined,
      };
    });
  }, []);

  const acknowledgeCompletion = useCallback((completionId: string) => {
    setTimer((current) => current?.completionPending && current.completionId === completionId ? readyTimer(current) : current);
  }, []);

  return (
    <WorkoutTimerContext.Provider value={{
      timer,
      attachWorkout,
      clearWorkout,
      startManualTimer,
      startRestTimer,
      startDurationTimer,
      pauseTimer,
      resumeTimer,
      restartTimer,
      setTimerSeconds,
      resetTimerToStart,
      stopTimer,
      resetTimer,
      acknowledgeCompletion,
    }}>
      {children}
    </WorkoutTimerContext.Provider>
  );
}

export function useWorkoutTimer() {
  const context = useContext(WorkoutTimerContext);
  if (!context) throw new Error("useWorkoutTimer doit être utilisé dans WorkoutTimerProvider");
  return context;
}
