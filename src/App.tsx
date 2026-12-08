import { Route, Routes } from "react-router";
import Landing from "@/pages/Landing";
import Dashboard from "@/pages/Dashboard";
import StoragePage from "@/pages/StoragePage";
import BacktestPage from "@/pages/BacktestPage";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/app" element={<Dashboard />} />
      <Route path="/app/storage" element={<StoragePage />} />
      <Route path="/app/backtest" element={<BacktestPage />} />
      <Route path="*" element={<Landing />} />
    </Routes>
  );
}
