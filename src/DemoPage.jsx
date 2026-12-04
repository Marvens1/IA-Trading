import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import { Link } from "react-router-dom";

const FILE_TYPES = [
  { value: ".md", label: "Markdown (.md)" },
  { value: ".json", label: "JSON (.json)" },
];

function DemoPage() {
  const [prompt, setPrompt] = useState("");
  const [name, setName] = useState("project-notes");
  const [extension, setExtension] = useState(".md");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const createFile = async (submitEvent) => {
    submitEvent.preventDefault();
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/copilot/actions/create-file", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt, name, extension }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || `Copilot API failed (${response.status}).`);
      setResult(payload);
    } catch (requestError) {
      setError(requestError.message || "Impossible de créer le fichier.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="demo-page">
      <header className="demo-header">
        <Link className="demo-back-link" to="/">‹ Retour à l’agenda</Link>
        <div className="demo-header-actions">
          <Link className="demo-nav-link" to="/team-chat">Chat équipe</Link>
          <Link className="demo-nav-link" to="/agents">Équipe d’agents</Link>
          <span className="demo-badge">Node.js · GitHub Copilot CLI</span>
        </div>
      </header>
      <section className="demo-content">
        <div className="demo-intro">
          <p className="demo-eyebrow">ACTION DÉMO</p>
          <h1>Créer un fichier avec Copilot</h1>
          <p>Décris ce que Copilot doit écrire. Le serveur génère le contenu et crée un fichier dans <code>workspace/copilot/</code>.</p>
        </div>
        <form className="demo-form" onSubmit={createFile}>
          <label htmlFor="copilot-prompt">Prompt</label>
          <textarea
            id="copilot-prompt"
            rows="8"
            maxLength="8000"
            required
            placeholder="Ex. Crée un plan de lancement en quatre étapes avec des critères de succès."
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
          />
          <div className="demo-file-fields">
            <label>
              Nom du fichier
              <input
                required
                minLength="1"
                maxLength="80"
                pattern={"[A-Za-z0-9][A-Za-z0-9_\\x2d]{0,79}"}
                title="Lettres, chiffres, tirets et underscores uniquement."
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              Type
              <select value={extension} onChange={(event) => setExtension(event.target.value)}>
                {FILE_TYPES.map((type) => <option value={type.value} key={type.value}>{type.label}</option>)}
              </select>
            </label>
          </div>
          <div className="demo-safety-note">La création est limitée à un nouveau fichier .md ou .json. Les fichiers existants ne sont pas écrasés.</div>
          <button className="demo-submit" type="submit" disabled={busy || !prompt.trim()}>
            {busy ? "Copilot prépare le fichier…" : "✦ Demander à Copilot"}
          </button>
        </form>
        {error && <div className="demo-error" role="alert">{error}<p>Vérifie que le serveur API tourne et que tu es connecté avec <code>npx copilot login</code>.</p></div>}
        {result && (
          <section className="demo-result" aria-live="polite">
            <div className="demo-result-heading"><span>Fichier créé</span><code>{result.path}</code></div>
            <div className="demo-preview">
              {extension === ".md" ? <ReactMarkdown>{result.content}</ReactMarkdown> : <pre>{result.content}</pre>}
            </div>
          </section>
        )}
      </section>
    </main>
  );
}

export default DemoPage;
