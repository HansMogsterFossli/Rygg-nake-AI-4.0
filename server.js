import express from "express";
import cors from "cors";
import OpenAI from "openai";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const sessions = {};
const dataFile = path.join(__dirname, "data.json");
if (!fs.existsSync(dataFile)) fs.writeFileSync(dataFile, JSON.stringify([], null, 2));

function loadData(){ return JSON.parse(fs.readFileSync(dataFile)); }
function saveData(d){ fs.writeFileSync(dataFile, JSON.stringify(d, null, 2)); }

app.post("/api/chat", async (req, res) => {
  try {
    const { sessionId, message } = req.body;
    if (!sessionId) return res.status(400).json({ error: "Missing sessionId" });

    if (!sessions[sessionId]) {
      sessions[sessionId] = [
        { role: "system", content: "Du er en fysioterapeut som kartlegger pasientens nakke- og ryggplager. Still ett spørsmål om gangen. Bruk enkle ord. Be om tall 0-10 der relevant. Basér spørsmålene på et standard NNRR-lignende skjema. Maks 10 oppfølgingsspørsmål. Når du er ferdig, skriv nøyaktig 'KLAR TIL OPP_SUMMERING' i svaret." }
      ];
    }

    sessions[sessionId].push({ role: "user", content: message });

    const userCount = sessions[sessionId].filter(m => m.role === "user").length - 1;
    if (userCount >= 10) {
      const finishMsg = "Takk — jeg har samlet nok informasjon. KLAR TIL OPP_SUMMERING";
      sessions[sessionId].push({ role: "assistant", content: finishMsg });
      return res.json({ reply: finishMsg });
    }

    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: sessions[sessionId],
      temperature: 0.2,
      max_tokens: 300
    });

    const reply = completion.choices[0].message.content;
    sessions[sessionId].push({ role: "assistant", content: reply });
    res.json({ reply });
  } catch (err) {
    console.error("Chat error:", err);
    res.status(500).json({ error: "Chat failed", detail: String(err) });
  }
});

app.post("/api/summary", async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId) return res.status(400).json({ error: "Missing sessionId" });
    const history = sessions[sessionId];
    if (!history) return res.status(400).json({ error: "No conversation for session" });

    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "Lag en kort, medisinsk oppsummering (2-6 setninger) av pasientens rygg- og nakkeplager, rettet til en lege. Inkluder hovedlokalisasjon, varighet, smerteintensitet på 0-10 hvis tilgjengelig, og hovedpåvirkning (arbeid/søvn/hverdag)." },
        ...history
      ],
      temperature: 0.2,
      max_tokens: 400
    });

    const summary = completion.choices[0].message.content;
    const all = loadData();
    const entry = { time: new Date().toISOString(), sessionId, summary, conversation: history };
    all.push(entry);
    saveData(all);
    delete sessions[sessionId];
    res.json({ summary });
  } catch (err) {
    console.error("Summary error:", err);
    res.status(500).json({ error: "Summary failed", detail: String(err) });
  }
});

app.get("/api/data", (req, res) => { res.json(loadData()); });

app.get("/api/download/:idx", (req, res) => {
  try {
    const idx = parseInt(req.params.idx);
    const all = loadData();
    if (isNaN(idx) || idx < 0 || idx >= all.length) return res.status(404).send("Not found");
    const entry = all[idx];
    res.setHeader("Content-Disposition", `attachment; filename=oppsummering_${idx}.txt`);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    let out = `Pasientoppsummering\nTid: ${entry.time}\n\nOppsummering:\n${entry.summary}\n\nSamtale:\n`;
    entry.conversation.forEach(m => { out += `${m.role.toUpperCase()}: ${m.content}\n`; });
    res.send(out);
  } catch (err) { res.status(500).send("Download failed"); }
});

app.post("/api/login", (req, res) => {
  const { password } = req.body;
  if (password === "rygg2025") res.json({ success: true }); else res.json({ success: false });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
