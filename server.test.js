const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

process.env.AZURE_DEVOPS_ORG = "TEST_ORG";
process.env.AZURE_DEVOPS_PAT = "test-pat";
process.env.MONITOR_WEBHOOK_TOKEN = "test-monitor-token";

const { app } = require("./server");

let httpServer;
let baseUrl;
const originalFetch = global.fetch;
const httpFetch = global.fetch;

function successResponse(poolId) {
  return new Response(
    JSON.stringify({
      value: [
        {
          id: poolId,
          name: poolId === 19 ? "SRV-HOMOLOGACOE" : "SRV-IIS01",
          status: "online",
          enabled: true,
          lastCompletedRequest: {
            requestId: 123,
            owner: { id: 456, name: "2026.12.14" },
            definition: { name: "Deploy" },
            result: "succeeded",
            finishTime: "2026-12-14T10:00:00Z"
          }
        }
      ]
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

function poolIdFromUrl(url) {
  return Number(String(url).match(/pools\/([0-9]+)/)?.[1]);
}

async function jsonPost(route, token) {
  const headers = { Accept: "application/json" };
  if (token !== undefined) headers["X-Monitor-Token"] = token;
  const response = await httpFetch(`${baseUrl}${route}`, { method: "POST", headers });
  return { status: response.status, body: await response.json() };
}

test.before(async () => {
  await new Promise((resolve) => {
    httpServer = app.listen(0, "127.0.0.1", resolve);
  });
  const address = httpServer.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  global.fetch = originalFetch;
  if (httpServer) {
    await new Promise((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test.afterEach(() => {
  global.fetch = originalFetch;
});

test("POST autenticado solicita a atualização", async () => {
  let calls = 0;
  global.fetch = async (url) => {
    calls += 1;
    return successResponse(poolIdFromUrl(url));
  };

  const result = await jsonPost("/api/monitoramento/azure-devops/refresh", "test-monitor-token");

  assert.equal(result.status, 200);
  assert.equal(result.body.refresh_requested, true);
  assert.equal(result.body.refresh_in_progress, false);
  assert.equal(result.body.message, "Atualização solicitada.");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls, 2);
});

test("POST sem token ou com token inválido retorna 401", async () => {
  const missing = await jsonPost("/api/monitoramento/azure-devops/refresh");
  const invalid = await jsonPost("/api/monitoramento/azure-devops/refresh", "token-errado");

  assert.equal(missing.status, 401);
  assert.equal(invalid.status, 401);
});

test("notificações simultâneas durante a consulta são agrupadas", async () => {
  let calls = 0;
  const pending = [];
  global.fetch = (url) => {
    calls += 1;
    const poolId = poolIdFromUrl(url);
    return new Promise((resolve) => {
      pending.push(() => resolve(successResponse(poolId)));
    });
  };

  const first = await jsonPost("/api/monitoramento/azure-devops/refresh", "test-monitor-token");
  const second = await jsonPost("/api/monitoramento/azure-devops/refresh", "test-monitor-token");

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(first.body.refresh_requested, true);
  assert.equal(second.body.refresh_in_progress, true);
  assert.equal(calls, 2);

  pending.forEach((resolve) => resolve());
  await new Promise((resolve) => setTimeout(resolve, 20));
});

test("consulta falha no Azure e se recupera na próxima atualização", async () => {
  global.fetch = async () =>
    new Response("Azure indisponível", { status: 503 });

  const failed = await httpFetch(`${baseUrl}/api/monitoramento/azure-devops/agents`);
  assert.equal(failed.status, 503);

  global.fetch = async (url) => successResponse(poolIdFromUrl(url));
  const recovered = await httpFetch(`${baseUrl}/api/monitoramento/azure-devops/agents`);
  const body = await recovered.json();

  assert.equal(recovered.status, 200);
  assert.equal(body.agents.length, 2);
});

test("API informa resultado cancelado e execução em andamento", async () => {
  global.fetch = async (url) => {
    const poolId = poolIdFromUrl(url);
    if (poolId === 19) {
      return new Response(
        JSON.stringify({
          value: [
            {
              id: 27,
              name: "SRV-HOMOLOGACOE",
              status: "online",
              enabled: true,
              lastCompletedRequest: {
                requestId: 5690,
                owner: { id: 2487, name: "20261214.1" },
                definition: { name: "SESC.PAINEL.HOMOLOG" },
                result: "canceled",
                assignTime: "2026-12-14T18:44:28.123Z",
                finishTime: "2026-12-14T18:50:45.563Z",
                planId: "ca971e47-d9fb-4d75-a1d2-5835c220e970"
              }
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        value: [
          {
            id: 26,
            name: "SRV-IIS01",
            status: "online",
            enabled: true,
            assignedRequest: {
              requestId: 5691,
              owner: { id: 2488, name: "20261214.1" },
              definition: { name: "SESC.PAINEL.PRODUÇÃO" },
              assignTime: "2026-12-14T18:45:06.450Z",
              queueTime: "2026-12-14T18:45:06.410Z",
              planId: "b6b72c1a-f84f-432f-915b-3c565f04c622"
            }
          }
        ]
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const response = await httpFetch(`${baseUrl}/api/monitoramento/azure-devops/agents`);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.agents[0].last_run.status, "completed");
  assert.equal(body.agents[0].last_run.result, "canceled");
  assert.equal(body.agents[1].last_run.status, "inProgress");
  assert.equal(body.agents[1].last_run.result, null);
});

test("polling mantém intervalos de 60 segundos e 5 segundos", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");

  assert.match(html, /const NORMAL_INTERVAL = 60_000;/);
  assert.match(html, /const ACTIVE_INTERVAL = 5_000;/);
  assert.match(html, /schedule\(hasActiveRun\(data\) \? ACTIVE_INTERVAL : NORMAL_INTERVAL\)/);
  assert.match(html, /schedule\(NORMAL_INTERVAL\)/);
  assert.match(html, /\$\{resultMarkup\}/);
  assert.match(html, /canceled: "Cancelada"/);
  assert.match(html, /Cancelada/);
  assert.match(html, /Sucesso/);
  assert.match(html, /Com avisos/);
});
