import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { hasError: boolean };

export default class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Erreur inattendue dans IronLog :", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="app-error-state" role="alert">
          <section className="app-error-state__card">
            <p className="app-error-state__eyebrow">IronLog</p>
            <h1>Cette page n’a pas pu s’ouvrir</h1>
            <p>Réessaie de la charger. Si le problème persiste, retourne à l’accueil.</p>
            <div className="app-error-state__actions">
              <button type="button" onClick={() => window.location.reload()}>Recharger la page</button>
              <a href="/">Retour à l’accueil</a>
            </div>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
