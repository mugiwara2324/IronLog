import Clock3 from "lucide-react/dist/esm/icons/clock-3.mjs";
import Pause from "lucide-react/dist/esm/icons/pause.mjs";
import Play from "lucide-react/dist/esm/icons/play.mjs";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw.mjs";
import Square from "lucide-react/dist/esm/icons/square.mjs";
import X from "lucide-react/dist/esm/icons/x.mjs";
import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";

import { useWorkoutTimer } from "../../contexts/WorkoutTimerContext";

function formatTimer(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const remainder = value % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function getTimerTitle(kind: string, exerciseName?: string, phaseTitle?: string) {
  if (kind === "rest") return `Repos${exerciseName ? ` · ${exerciseName}` : ""}`;
  if (kind === "duration") return phaseTitle ?? "Phase chronométrée";
  if (kind === "manual") return "Chrono manuel";
  return "Chrono de séance";
}

export default function WorkoutTimerDock({ focusedPage = false }: { focusedPage?: boolean }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const {
    timer,
    startManualTimer,
    pauseTimer,
    resumeTimer,
    restartTimer,
    setTimerSeconds,
    resetTimerToStart,
    stopTimer,
  } = useWorkoutTimer();
  const [isOpen, setIsOpen] = useState(false);
  const [confirmingStop, setConfirmingStop] = useState<{ exerciseId: string; setIndex: number } | null>(null);
  const [minutes, setMinutes] = useState("0");
  const [secondsInput, setSecondsInput] = useState("0");

  const closeModal = () => {
    setIsOpen(false);
    setConfirmingStop(null);
  };

  useEffect(() => {
    if (!isOpen) return;
    setMinutes("0");
    setSecondsInput("0");
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
        setConfirmingStop(null);
      }
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    setIsOpen(false);
    setConfirmingStop(null);
  }, [pathname]);

  if (!timer) return null;

  const isManual = timer.kind === "manual";
  const isCountdown = timer.kind === "rest" || timer.kind === "duration";
  const isStoppedAtZero = !timer.running && (timer.manualStopped || (isCountdown && timer.remainingSeconds === 0));
  const shouldLabelLaunch = !timer.running && (
    isStoppedAtZero ||
    (isManual && timer.elapsedSeconds === 0) ||
    (isCountdown && timer.remainingSeconds === timer.totalSeconds)
  );
  const isCompletePending = Boolean(timer.completionPending);
  const shownSeconds = isManual ? timer.elapsedSeconds : timer.remainingSeconds;
  const title = getTimerTitle(timer.kind, timer.exerciseName, timer.phaseTitle);
  const hint = isCompletePending
    ? "Phase terminée · validation à reprendre"
    : timer.kind === "ready"
      ? "Prêt quand tu l’es"
      : timer.running
        ? timer.kind === "rest" ? "Récupération en cours" : "Chrono en cours"
        : isStoppedAtZero ? "Chrono arrêté" : shouldLabelLaunch ? "Prêt à démarrer" : "En pause";

  const handleApplyTime = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const minutesValue = Math.max(0, Number(minutes) || 0);
    const secondsValue = Math.min(59, Math.max(0, Number(secondsInput) || 0));
    setTimerSeconds(minutesValue * 60 + secondsValue);
  };

  const requestStop = () => {
    if (timer.kind === "duration" && timer.exerciseId && timer.setIndex !== undefined && !isCompletePending) {
      setIsOpen(true);
      setConfirmingStop({ exerciseId: timer.exerciseId, setIndex: timer.setIndex });
      return;
    }
    resetTimerToStart();
  };

  const confirmSetValidation = () => {
    setConfirmingStop(null);
    stopTimer();
  };

  const stopWithoutValidation = () => {
    setConfirmingStop(null);
    resetTimerToStart();
  };

  const controls = (
    <>
      <button
        type="button"
        className="is-primary"
        disabled={isCompletePending}
        onClick={isCompletePending
          ? undefined
          : timer.kind === "ready"
            ? startManualTimer
            : timer.running ? pauseTimer : resumeTimer}
      >
        {timer.running ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
        {isCompletePending ? "Validation en cours" : timer.kind === "ready" ? "Lancer" : timer.running ? "Pause" : shouldLabelLaunch ? "Lancer" : "Reprendre"}
      </button>
      <button type="button" onClick={restartTimer} disabled={timer.kind === "ready" || isCompletePending}>
        <RotateCcw size={17} aria-hidden="true" /> Relancer
      </button>
      <button type="button" className="is-stop" onClick={requestStop} disabled={timer.kind === "ready" || isCompletePending}>
        <Square size={15} aria-hidden="true" /> Arrêter
      </button>
    </>
  );

  return (
    <>
      <aside className={`workout-timer-dock${focusedPage ? " is-focused-page" : ""}`} aria-label="Chronomètre de la séance">
        <button
          type="button"
          className="workout-timer-dock__open"
          onClick={() => setIsOpen(true)}
          aria-haspopup="dialog"
          aria-label={`Agrandir le chrono : ${title}`}
        >
          <span className="workout-timer-dock__identity">
            <span className="workout-timer-dock__eyebrow"><Clock3 size={14} aria-hidden="true" />{title}</span>
            <span className="workout-timer-dock__hint" aria-live="polite">{hint}</span>
          </span>
          <strong className="workout-timer-dock__time" aria-live="off">{formatTimer(shownSeconds)}</strong>
        </button>
        <div className="workout-timer-dock__actions">
          {timer.kind === "ready" ? (
            <button type="button" className="is-primary" onClick={startManualTimer} aria-label="Lancer le chrono manuel" title="Lancer le chrono">
              <Play size={17} aria-hidden="true" />
            </button>
          ) : isCompletePending ? (
            <button type="button" className="is-primary workout-timer-dock__resume" onClick={() => navigate(`/workout-active/${timer.workoutId}`)}>
              Reprendre la séance
            </button>
          ) : (
            <>
              <button type="button" onClick={timer.running ? pauseTimer : resumeTimer} aria-label={timer.running ? "Mettre le chrono en pause" : shouldLabelLaunch ? "Lancer le chrono" : "Reprendre le chrono"} title={timer.running ? "Pause" : shouldLabelLaunch ? "Lancer" : "Reprendre"}>
                {timer.running ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
              </button>
              <button type="button" onClick={restartTimer} aria-label="Relancer le chrono" title="Relancer">
                <RotateCcw size={16} aria-hidden="true" />
              </button>
              <button type="button" className="is-stop" onClick={requestStop} aria-label="Arrêter le chrono" title="Arrêter">
                <Square size={14} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
        {isCountdown && timer.kind === "duration" && !isCompletePending && (
          <span className="workout-timer-dock__progress" aria-hidden="true" style={{ width: `${timer.remainingSeconds === 0 && !timer.running ? 0 : Math.min(100, Math.max(0, ((timer.totalSeconds - timer.remainingSeconds) / Math.max(1, timer.totalSeconds)) * 100))}%` }} />
        )}
      </aside>

      {isOpen && createPortal(
        <div className="workout-timer-modal-backdrop" onClick={closeModal}>
          <section
            className="workout-timer-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workout-timer-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="workout-timer-modal__header">
              <div className="workout-timer-modal__heading">
                <span className="workout-timer-modal__icon"><Clock3 size={19} aria-hidden="true" /></span>
                <div>
                  <p>Chronomètre</p>
                  <h2 id="workout-timer-modal-title">{title}</h2>
                </div>
              </div>
              <button type="button" className="workout-timer-modal__close" onClick={closeModal} aria-label="Fermer le chrono">
                <X size={19} aria-hidden="true" />
              </button>
            </header>

            <div className="workout-timer-modal__readout" aria-live="off">
              <strong>{formatTimer(shownSeconds)}</strong>
              <span className={timer.running ? "is-running" : ""}>{hint}</span>
            </div>

            <div className="workout-timer-modal__controls">{controls}</div>

            {confirmingStop && timer.kind === "duration" && timer.exerciseId === confirmingStop.exerciseId && timer.setIndex === confirmingStop.setIndex && !isCompletePending && (
              <div className="workout-timer-modal__confirmation" role="alertdialog" aria-labelledby="workout-timer-confirmation-title">
                <h3 id="workout-timer-confirmation-title">Valider la série en cours ?</h3>
                <div className="workout-timer-modal__confirmation-actions">
                  <button type="button" className="is-primary" onClick={confirmSetValidation}>Valider la série</button>
                  <button type="button" className="is-stop" onClick={stopWithoutValidation}>Arrêter sans valider</button>
                  <button type="button" onClick={() => setConfirmingStop(null)}>Continuer</button>
                </div>
              </div>
            )}

            <form className="workout-timer-modal__form" onSubmit={handleApplyTime}>
              <div className="workout-timer-modal__form-heading">
                <div>
                  <h3>Définir un minuteur</h3>
                </div>
              </div>
              <div className="workout-timer-modal__time-inputs">
                <label>
                  <span>Minutes</span>
                  <input type="number" inputMode="numeric" min="0" max="9999" value={minutes} onChange={(event) => setMinutes(event.target.value)} disabled={timer.kind === "ready" || isCompletePending} />
                </label>
                <span className="workout-timer-modal__time-separator" aria-hidden="true">:</span>
                <label>
                  <span>Secondes</span>
                  <input type="number" inputMode="numeric" min="0" max="59" value={secondsInput} onChange={(event) => setSecondsInput(event.target.value)} disabled={timer.kind === "ready" || isCompletePending} />
                </label>
              </div>
              <button type="submit" className="workout-timer-modal__apply" disabled={timer.kind === "ready" || isCompletePending}>Appliquer</button>
            </form>
            {isCompletePending && (
              <button type="button" className="workout-timer-modal__resume-session" onClick={() => navigate(`/workout-active/${timer.workoutId}`)}>
                Reprendre la séance pour valider cette phase
              </button>
            )}
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
