require("dotenv").config();
const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const LOG_FILE = path.join(__dirname, "payouts_log.json");

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (req, res) => {
  res.status(200).json({ ok: true, status: "running" });
});

app.post("/api/faucetpay-payout", async (req, res) => {
  try {
    const { walletAddress, completedSeconds, sessionId } = req.body;

    if (!walletAddress || typeof walletAddress !== "string") {
      return res.status(400).json({ ok: false, error: "Adresse portefeuille manquante." });
    }

    if (typeof completedSeconds !== "number" || completedSeconds < 3600) {
      return res.status(400).json({
        ok: false,
        error: "Chrono de 60 minutes non termine.",
        completedSeconds: completedSeconds || 0
      });
    }

    const usdAmount = Number(process.env.PAYOUT_USD_AMOUNT || "0.002");
    const currency = process.env.PAYOUT_CURRENCY || "XMR";
    const apiKey = process.env.FAUCETPAY_API_KEY || "";

    const entry = {
      timestamp: new Date().toISOString(),
      sessionId: sessionId || "unknown",
      walletAddress: walletAddress.trim(),
      amountUsd: usdAmount,
      currency,
      completedSeconds,
      status: apiKey && apiKey !== "VOTRE_CLE_API_FAUCETPAY_ICI" ? "QUEUED_FAUCETPAY" : "SIMULATED_NO_API_KEY"
    };

    if (apiKey && apiKey !== "VOTRE_CLE_API_FAUCETPAY_ICI") {
      const xmrPriceUsd = 180;
      const xmrAmount = usdAmount / xmrPriceUsd;
      const satoshis = Math.max(1, Math.round(xmrAmount * 1e12));

      const formBody = new URLSearchParams({
        api_key: apiKey,
        to: walletAddress.trim(),
        amount: String(satoshis),
        currency: currency
      });

      const fpRes = await fetch("https://faucetpay.io/api/v1/send", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: formBody.toString()
      });

      const fpData = await fpRes.json();
      entry.faucetpayResponse = fpData;
      entry.status = fpData && fpData.status === 200 ? "PAID" : "FAUCETPAY_ERROR";
    }

    let logs = [];
    if (fs.existsSync(LOG_FILE)) {
      logs = JSON.parse(fs.readFileSync(LOG_FILE, "utf8"));
    }
    logs.push(entry);
    fs.writeFileSync(LOG_FILE, JSON.stringify(logs, null, 2), "utf8");

    return res.json({
      ok: true,
      message: "Cycle de 60 minutes valide. Paiement de 0.002 USD traite.",
      payout: entry
    });
  } catch (err) {
    console.error("Erreur payout:", err);
    return res.status(500).json({ ok: false, error: "Erreur serveur lors du paiement." });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Serveur MRGODA actif sur le port ${PORT}`);
});
