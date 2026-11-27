import Router from "./routes/Router";
import AppErrorBoundary from "./components/layout/AppErrorBoundary";

function App() {
  return <AppErrorBoundary><Router /></AppErrorBoundary>;
}

export default App;
