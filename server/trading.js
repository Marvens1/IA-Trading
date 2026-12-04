import { AGENT_TEAM, PROJECT_CHIEF } from "./agents.js";
import { generateTradingDecision, generateTradingDiscussion } from "./copilot.js";
import { appendTeamMessage } from "./teamChat.js";
import {
  completeTradingRun,
  failTradingRun,
  fetchMarketSnapshot,
  getPaperAccount,
  hasActiveTradingRuns,
  interruptTradingRuns,
  processStops,
  queueTradingRun,
  startTradingRun,
  TRADING_SCHEDULE,
} from "./tradingStore.js";

let queue = Promise.resolve();

export { hasActiveTradingRuns };

export function initializeTrading() {
  const interrupted = interruptTradingRuns();
  if (interrupted) {
    appendTeamMessage({
      senderId: "system",
      messageType: "error",
      content: `${interrupted} analyse(s) de trading simulé interrompue(s) par l'arrêt du serveur. Vérifiez l'historique avant de continuer.`,
    });
  }
}

export function scheduleCrossedTradingRuns(previous, next) {
  if (previous.workYear !== next.workYear || previous.month !== next.month || previous.day !== next.day) return;
  const { intervalMinutes, firstMinute, lastMinute } = TRADING_SCHEDULE;
  const minute = Math.floor(Math.min(next.minute, lastMinute) / intervalMinutes) * intervalMinutes;
  if (minute < firstMinute || minute <= previous.minute) return;
  const position = { workYear: next.workYear, month: next.month, day: next.day, minute };
  const id = queueTradingRun(position, minute);
  if (!id) return;
  queue = queue.then(() => runTradingSession(id, position));
}

export async function stopTrading() {
  await queue;
}

async function runTradingSession(id, position) {
  if (!startTradingRun(id)) return;
  const eventTitle = "Analyse crypto et décision simulée";
  const post = (senderId, messageType, content) => appendTeamMessage({
    senderId, messageType, content, position, eventId: id, eventTitle,
  });
  try {
    post("system", "event", "Début de l’analyse BTC/ETH en simulation. La timeline attend la fin de la discussion.");
    const snapshot = await fetchMarketSnapshot();
    const stops = processStops(id, snapshot);
    for (const stop of stops) {
      post("system", "decision", `Stop simulé : vente de ${stop.quantity} ${stop.asset} au dernier cours observé ${stop.price} USD. Le stop n'est pas garanti.`);
    }
    const account = getPaperAccount(snapshot);
    post("system", "event", `Cours Kraken récupérés à ${snapshot.fetchedAt} : BTC ${snapshot.prices.BTC} USD, ETH ${snapshot.prices.ETH} USD. Ce sont des derniers cours, sans horodatage de transaction fourni.`);
    const discussion = [];
    for (const agent of AGENT_TEAM) {
      const content = (await generateTradingDiscussion({ agent, snapshot, account, discussion })).trim().slice(0, 4000);
      if (!content) throw new Error(`L'analyse de ${agent.name} est vide.`);
      discussion.push({ agent: agent.name, role: agent.role, content });
      post(agent.id, "reply", content);
    }
    const decision = await generateTradingDecision({ snapshot, account, discussion });
    const executionSnapshot = await fetchMarketSnapshot();
    const laterStops = processStops(id, executionSnapshot);
    for (const stop of laterStops) {
      post("system", "decision", `Stop simulé : vente de ${stop.quantity} ${stop.asset} au dernier cours observé ${stop.price} USD. Le stop n'est pas garanti.`);
    }
    if (decision?.action === "BUY" && [...stops, ...laterStops].some((stop) => stop.asset === decision.asset)) {
      throw new Error("Nouvel achat refusé : un stop sur cet actif a été déclenché pendant cette analyse.");
    }
    const outcome = completeTradingRun(id, executionSnapshot, decision);
    post(PROJECT_CHIEF.id, "decision", `Décision simulée : ${JSON.stringify(outcome)}. Cotations d'exécution récupérées à ${executionSnapshot.fetchedAt} ; frais et spread non modélisés.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failTradingRun(id, message);
    console.error("Paper trading session failed:", error);
    post("system", "error", `Analyse simulée interrompue : ${message}. Aucun nouvel ordre de décision n'a été exécuté ; les stops déjà vérifiés restent enregistrés.`);
  }
}
