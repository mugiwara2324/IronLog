import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";

import BottomNavigation from "../components/layout/BottomNavigation";
import PwaUpdateNotice from "../components/layout/PwaUpdateNotice";
import WorkoutTimerDock from "../components/layout/WorkoutTimerDock";
import { useWorkoutTimer } from "../contexts/WorkoutTimerContext";

interface Props {
  children: ReactNode;
}

export default function MobileLayout({ children }: Props) {
  const { pathname } = useLocation();
  const { timer } = useWorkoutTimer();
  const isAuthPage = ["/login", "/register", "/reset-password"].includes(pathname);
  const isFocusedPage = /^\/(exercises(?:\/[^/]+(?:\/edit)?)?|workouts\/[^/]+(?:\/edit)?|workout-active\/[^/]+|workout-history\/[^/]+(?:\/edit)?|session)$/.test(pathname);

  return (
    <div className={`app-shell${timer && !isAuthPage ? " app-shell--with-timer" : ""}${isFocusedPage ? " app-shell--focused" : ""}`}>
      <main className={`app-content${isAuthPage ? " auth-content" : ""}`}>{children}</main>

      {!isAuthPage && !isFocusedPage && <BottomNavigation />}
      {!isAuthPage && <WorkoutTimerDock focusedPage={isFocusedPage} />}
      <PwaUpdateNotice />
    </div>
  );
}
