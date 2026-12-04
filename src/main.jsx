import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import App from "./App.jsx";
import AgentPage from "./AgentPage.jsx";
import DemoPage from "./DemoPage.jsx";
import TeamChatPage from "./TeamChatPage.jsx";
import TradingPage from "./TradingPage.jsx";
import TradingChatPage from "./TradingChatPage.jsx";
import TradingTerminal from "./TradingTerminal.jsx";
import "./style.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<App />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route path="/agents" element={<TradingPage />} />
        <Route path="/trading-chat" element={<TradingChatPage />} />
        <Route path="/trading" element={<TradingTerminal />} />
        <Route path="/poems" element={<AgentPage />} />
        <Route path="/team-chat" element={<TeamChatPage />} />
        <Route path="*" element={<main className="demo-page"><h1>Page introuvable</h1><a href="/">Retour à l’agenda</a></main>} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
