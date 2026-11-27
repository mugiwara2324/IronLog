import { useEffect, useState } from "react";

import { useParams, useSearchParams, useNavigate } from "react-router-dom";

import { supabase } from "../../lib/supabase";

export default function ExerciseEdit() {
  const { id } = useParams();

  const [searchParams] = useSearchParams();

  const navigate = useNavigate();

  const workoutExerciseId = searchParams.get("workoutExercise");

  const [exercise, setExercise] = useState<any>(null);

  const [workoutExercise, setWorkoutExercise] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const [sets, setSets] = useState("");

  const [reps, setReps] = useState("");

  const [weight, setWeight] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function load() {
      if (!id || !workoutExerciseId) {
        setErrorMessage("La séance associée à cet exercice est introuvable.");
        setLoading(false);
        return;
      }
      setLoading(true);
      setErrorMessage(null);

      try {
        const [exerciseResult, workoutResult] = await Promise.all([
          supabase.from("exercises").select("*").eq("id", id).limit(1),
          supabase.from("workout_exercises").select("*").eq("id", workoutExerciseId).limit(1),
        ]);
        if (exerciseResult.error) throw exerciseResult.error;
        if (workoutResult.error) throw workoutResult.error;

        const exerciseData = exerciseResult.data?.[0] ?? null;
        const wd = workoutResult.data?.[0] ?? null;
        if (!exerciseData || !wd) throw new Error("Données d’exercice introuvables.");
        if (!isMounted) return;

        setExercise(exerciseData);
        setWorkoutExercise(wd);
        setSets(wd.sets == null ? "" : String(wd.sets));
        setReps(wd.reps == null ? "" : String(wd.reps));
        setWeight(wd.weight == null ? "" : String(wd.weight));
      } catch (error) {
        console.error("Erreur chargement de l’exercice :", error);
        if (isMounted) setErrorMessage("Impossible de charger cet exercice. Vérifie ta connexion puis réessaie.");
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    // This route effect owns the loading state for its remote reads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return () => { isMounted = false; };
  }, [id, workoutExerciseId]);

  if (loading) return <div className="page-loading-state" role="status">Chargement de l’exercice…</div>;
  if (!exercise || !workoutExercise) return <div className="rounded-2xl border border-[var(--line)] bg-neutral-900 p-5" role="alert"><p>{errorMessage ?? "Cet exercice n’est plus disponible."}</p><button type="button" onClick={() => navigate(-1)} className="page-back-control mt-4 rounded-xl px-4 py-2">Retour</button></div>;

  async function save() {
    const numericSets = Number(sets);
    const numericWeight = Number(weight);
    if (!Number.isInteger(numericSets) || numericSets < 1 || !Number.isFinite(numericWeight) || numericWeight < 0 || !reps.trim()) {
      setErrorMessage("Renseigne au moins une série, les répétitions et un poids valide.");
      return;
    }
    setErrorMessage(null);

    const { data: oldExerciseData } = await supabase
      .from("workout_exercises")
      .select("*")
      .eq("id", workoutExerciseId)
      .limit(1);

    const oldExercise =
      oldExerciseData && oldExerciseData[0] ? oldExerciseData[0] : null;

    if (!oldExercise) {
      return;
    }

    // Vérifie si le poids a changé

    if (Number(oldExercise.weight) !== numericWeight) {
      await supabase.from("weight_history").insert({
        exercise_id: id,
        old_weight: oldExercise.weight,
        new_weight: numericWeight,
        date: new Date().toISOString(),
      });
    }

    const { error } = await supabase
      .from("workout_exercises")
      .update({ sets: numericSets, reps, weight: numericWeight })
      .eq("id", workoutExerciseId);

    if (error) {
      setErrorMessage("La modification n’a pas pu être enregistrée. Réessaie.");
      return;
    }

    navigate(-1);
  }

  return (
    <div>
      <button onClick={() => navigate(-1)} className="page-back-control text-neutral-400">
        ← Retour
      </button>

      <h1
        className="
            text-3xl
            font-bold
            mt-6
            "
      >
        Modifier
        <br />
        {exercise.name}
      </h1>

      <div
        className="
            mt-8
            space-y-4
            "
      >
        <div>
          <label className="field-label" htmlFor="edit-exercise-sets">Séries</label>

          <input
            id="edit-exercise-sets"
            type="number"
            value={sets}
            min="1"
            onChange={(e) => setSets(e.target.value)}
            className="
                w-full
                bg-neutral-900
                rounded-xl
                p-4
                "
          />
        </div>

        <div>
          <label className="field-label" htmlFor="edit-exercise-reps">Répétitions</label>

          <input
            id="edit-exercise-reps"
            value={reps}
            onChange={(e) => setReps(e.target.value)}
            className="
                w-full
                bg-neutral-900
                rounded-xl
                p-4
                "
          />
        </div>

        <div>
          <label className="field-label" htmlFor="edit-exercise-weight">Charge (kg)</label>

          <input
            id="edit-exercise-weight"
            type="number"
            value={weight}
            min="0"
            step="0.5"
            onChange={(e) => setWeight(e.target.value)}
            className="
                w-full
                bg-neutral-900
                rounded-xl
                p-4
                "
          />
        </div>
      </div>

      {errorMessage && <p role="alert" className="mt-4 text-sm text-red-400">{errorMessage}</p>}

      <button
        onClick={save}
        className="
            mt-8
            w-full
            bg-white
            text-black
            rounded-2xl
            py-4
            font-semibold
            "
      >
        Enregistrer
      </button>
    </div>
  );
}
