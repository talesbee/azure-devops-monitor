require("dotenv").config();

const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const ORG = process.env.AZURE_DEVOPS_ORG || "GTISESCMT";
const PAT = process.env.AZURE_DEVOPS_PAT;
const isPatConfigured =
  Boolean(PAT) &&
  PAT !== "SEU_PAT" &&
  PAT !== "SEU_PAT_AQUI";

const POOLS = [
  { pool_id: 19, name: "Homologação", expected_agent: "SRV-HOMOLOGACOE" },
  { pool_id: 18, name: "Produção", expected_agent: "SRV-IIS01" }
];

app.use(express.static(path.join(__dirname)));

function toIso(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeRun(agent) {
  const active = agent.assignedRequest || null;
  const completed = agent.lastCompletedRequest || null;
  const request = active || completed;

  if (!request) return null;

  const result = String(request.result || "").toLowerCase();
  const isActive = Boolean(active);

  // O endpoint de Agent Pools não fornece necessariamente um campo "status"
  // para lastCompletedRequest. A presença em assignedRequest indica execução ativa.
  let status;
  if (isActive) {
    status = "inProgress";
  } else if (result === "failed") {
    status = "failed";
  } else {
    status = "completed";
  }

  const owner = request.owner || {};
  const definition = request.definition || {};

  return {
    request_id: request.requestId ?? null,
    build_id: owner.id ?? request.planId ?? null,
    build_number: owner.name || null,
    pipeline: definition.name || null,
    status,
    result: request.result || null,
    started_at: toIso(request.assignTime || request.receiveTime || request.queueTime),
    queued_at: toIso(request.queueTime),
    finished_at: toIso(request.finishTime),
    plan_id: request.planId || null
  };
}

async function getPool(pool) {
  const url = new URL(
    `https://dev.azure.com/${encodeURIComponent(ORG)}/_apis/distributedtask/pools/${pool.pool_id}/agents`
  );

  url.search = new URLSearchParams({
    includeCapabilities: "true",
    includeAssignedRequest: "true",
    includeLastCompletedRequest: "true",
    "api-version": "7.1"
  }).toString();

  const basic = Buffer.from(`:${PAT}`, "utf8").toString("base64");

  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Basic ${basic}`
    },
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    const body = await response.text();
    const error = new Error(
      `Azure DevOps retornou HTTP ${response.status} ao consultar o pool ${pool.pool_id}.`
    );
    error.status = response.status;
    error.details = body.slice(0, 500);
    throw error;
  }

  const payload = await response.json();
  const agents = Array.isArray(payload.value) ? payload.value : [];

  // Primeiro tenta localizar o agente esperado; se o nome divergir, usa o primeiro.
  const agent =
    agents.find((item) => item.name === pool.expected_agent) ||
    agents[0] ||
    null;

  return {
    pool_id: pool.pool_id,
    name: pool.name,
    agent: agent?.name || pool.expected_agent,
    agent_id: agent?.id ?? null,
    agent_status: agent?.status || "unknown",
    enabled: agent?.enabled ?? null,
    last_run: agent ? normalizeRun(agent) : null,
    error: null
  };
}

app.get("/api/monitoramento/azure-devops/agents", async (_req, res) => {
  if (!isPatConfigured) {
    return res.status(500).json({
      error: "AZURE_DEVOPS_PAT não configurado. Crie o arquivo .env a partir de .env.example."
    });
  }

  try {
    const agents = await Promise.all(POOLS.map(getPool));
    return res.json({
      updated_at: new Date().toISOString(),
      agents
    });
  } catch (error) {
    console.error("[Azure DevOps]", error.message);
    if (error.details) console.error(error.details);

    return res.status(error.status || 502).json({
      error: error.message || "Falha ao consultar o Azure DevOps."
    });
  }
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.listen(PORT, () => {
    console.log(`Servidor iniciado na porta ${PORT}`);
    console.log(`Acesso local: http://localhost:${PORT}`);
    console.log(`Acesso na rede: http://SEU_IP:${PORT}`);
});
