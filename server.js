require("dotenv").config();
const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const LOG_FILE = path.join(__dirname, "payouts_log.json");

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/favicon.ico", (req, res) => {
  res.status(204).end();
});

async function getTrxPriceUsd() {
  const fallback = Number(process.env.TRX_FALLBACK_PRICE_USD || "0.16");
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=tron&vs_currencies=usd", {
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!res.ok) return fallback;
    const data = await res.json();
    const price = Number(data?.tron?.usd);
    return Number.isFinite(price) && price > 0 ? price : fallback;
  } catch {
    return fallback;
  }
}

app.get("/health", (req, res) => {
  res.status(200).json({ ok: true, status: "running", payoutCurrency: process.env.PAYOUT_CURRENCY || "TRX" });
});

app.post("/api/faucetpay-payout", async (req, res) => {
  try {
    const { walletAddress, completedSeconds, sessionId } = req.body;

    if (!walletAddress || typeof walletAddress !== "string" || !walletAddress.trim()) {
      return res.status(400).json({ ok: false, error: "Adresse TRX ou e-mail FaucetPay manquant." });
    }

    if (typeof completedSeconds !== "number" || completedSeconds < 3600) {
      return res.status(400).json({
        ok: false,
        error: "Chrono de 60 minutes non termine.",
        completedSeconds: completedSeconds || 0
      });
    }

    const usdAmount = Number(process.env.PAYOUT_USD_AMOUNT || "0.002");
    const currency = (process.env.PAYOUT_CURRENCY || "TRX").toUpperCase();
    const apiKey = (process.env.FAUCETPAY_API_KEY || "").trim();
    const trxPriceUsd = await getTrxPriceUsd();
    const trxAmount = usdAmount / trxPriceUsd;
    const sunAmount = Math.max(1, Math.round(trxAmount * 1e6));

    const entry = {
      timestamp: new Date().toISOString(),
      sessionId: sessionId || "unknown",
      walletAddress: walletAddress.trim(),
      amountUsd: usdAmount,
      trxPriceUsd,
      trxAmount: Number(trxAmount.toFixed(6)),
      sunAmount,
      currency,
      completedSeconds,
      status: apiKey && !apiKey.startsWith("VOTRE_CLE_API_FAUCETPAY") ? "PENDING_FAUCETPAY" : "SIMULATED_NO_API_KEY"
    };

    if (apiKey && !apiKey.startsWith("VOTRE_CLE_API_FAUCETPAY")) {
      const formBody = new URLSearchParams({
        api_key: apiKey,
        to: walletAddress.trim(),
        amount: String(sunAmount),
        currency: currency
      });

      const fpRes = await fetch("https://faucetpay.io/api/v1/send", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: formBody.toString()
      });

      const fpData = await fpRes.json();
      entry.faucetpayResponse = fpData;
      entry.status = fpData && Number(fpData.status) === 200 ? "PAID" : "FAUCETPAY_ERROR";
    }

    let logs = [];
    if (fs.existsSync(LOG_FILE)) {
      logs = JSON.parse(fs.readFileSync(LOG_FILE, "utf8"));
    }
    logs.push(entry);
    fs.writeFileSync(LOG_FILE, JSON.stringify(logs, null, 2), "utf8");

    return res.json({
      ok: true,
      message: `Cycle de 60 minutes valide. Paiement de ${usdAmount} USD (${entry.trxAmount} ${currency}) traite.`,
      payout: entry
    });
  } catch (err) {
    console.error("Erreur payout TRX:", err);
    return res.status(500).json({ ok: false, error: "Erreur serveur lors du paiement TRX." });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Serveur MRGODA actif sur le port ${PORT}`);
});
