import express, { type Request, type Response } from "express";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  HISTORY_CATEGORIES,
  isHistoryCategory,
  type HistoryCategory,
} from "./categories";
import { dashboardHtml } from "./dashboard";
import type { HistoryCatalogEntry } from "./contract";
import type { HistoryRecordInput, HistoryStore } from "./store";

const MAX_BATCH_SIZE = 1_000;
const MAX_PAGE_SIZE = 1_000;

function fail(res: Response, status: number, message: string) {
  return res.status(status).json({ error: message });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function cookieValue(header: string | undefined, name: string): string | null {
  const item = header
    ?.split(";")
    .map(value => value.trim())
    .find(value => value.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : null;
}

function secretsMatch(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return (
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

function parseRecord(
  value: unknown,
  index: number
): HistoryRecordInput | string {
  if (!isRecord(value)) return `records[${index}] must be an object`;
  const category = value.category;
  const sourceTable = value.sourceTable;
  const sourceRecordId = value.sourceRecordId;
  if (!isHistoryCategory(category))
    return `records[${index}].category must be one of: ${HISTORY_CATEGORIES.join(", ")}`;
  if (typeof sourceTable !== "string" || !sourceTable.trim())
    return `records[${index}].sourceTable is required`;
  if (typeof sourceRecordId !== "string" || !sourceRecordId.trim())
    return `records[${index}].sourceRecordId is required`;
  if (!isRecord(value.payload))
    return `records[${index}].payload must be an object`;
  if (
    value.vehicleNumber !== undefined &&
    value.vehicleNumber !== null &&
    (!Number.isInteger(value.vehicleNumber) || Number(value.vehicleNumber) <= 0)
  )
    return `records[${index}].vehicleNumber must be a positive integer or null`;
  if (
    value.occurredAt !== undefined &&
    value.occurredAt !== null &&
    (typeof value.occurredAt !== "string" ||
      Number.isNaN(Date.parse(value.occurredAt)))
  )
    return `records[${index}].occurredAt must be an ISO date or null`;
  return {
    category,
    sourceTable: sourceTable.trim(),
    sourceRecordId: sourceRecordId.trim(),
    vehicleNumber:
      value.vehicleNumber === null || value.vehicleNumber === undefined
        ? null
        : Number(value.vehicleNumber),
    occurredAt:
      value.occurredAt === null || value.occurredAt === undefined
        ? null
        : value.occurredAt,
    actor:
      value.actor === null || value.actor === undefined
        ? null
        : String(value.actor),
    payload: value.payload,
  };
}

export function createHistoryApp(store: HistoryStore) {
  const app = express();
  const sessions = new Set<string>();
  app.disable("x-powered-by");
  app.use(express.json({ limit: process.env.HISTORY_MAX_BODY ?? "2mb" }));

  app.use((req, res, next) => {
    if (["/", "/health", "/auth/login", "/auth/logout"].includes(req.path))
      return next();
    const expected = process.env.HISTORY_API_TOKEN;
    const session = cookieValue(req.headers.cookie, "history_session");
    if (session && sessions.has(session)) return next();
    const authorization = req.header("authorization");
    if (expected && authorization === `Bearer ${expected}`) return next();
    if (!expected && !process.env.HISTORY_ADMIN_PASSWORD)
      return fail(res, 503, "History authentication is not configured");
    if (req.path.startsWith("/v1/")) return fail(res, 401, "Unauthorized");
    return next();
  });

  app.get("/", (_req, res) => res.type("html").send(dashboardHtml()));

  app.get("/auth/session", (req, res) => {
    const session = cookieValue(req.headers.cookie, "history_session");
    return res
      .status(session && sessions.has(session) ? 200 : 401)
      .json({ authenticated: !!session && sessions.has(session) });
  });

  app.post("/auth/login", (req, res) => {
    const expected = process.env.HISTORY_ADMIN_PASSWORD;
    if (!expected)
      return fail(res, 503, "History admin password is not configured");
    const password =
      isRecord(req.body) && typeof req.body.password === "string"
        ? req.body.password
        : "";
    if (!secretsMatch(password, expected))
      return fail(res, 401, "Invalid credentials");
    const session = randomBytes(32).toString("hex");
    sessions.add(session);
    res.setHeader(
      "Set-Cookie",
      `history_session=${encodeURIComponent(session)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${process.env.HISTORY_COOKIE_SECURE === "true" ? "; Secure" : ""}`
    );
    return res.json({ authenticated: true });
  });

  app.post("/auth/logout", (req, res) => {
    const session = cookieValue(req.headers.cookie, "history_session");
    if (session) sessions.delete(session);
    res.setHeader(
      "Set-Cookie",
      "history_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
    );
    return res.json({ authenticated: false });
  });

  app.get("/v1/catalog", async (_req, res) => {
    try {
      return res.json({ ok: true, entries: await store.listCatalog() });
    } catch (error) {
      console.error("[history-server] catalog read failed", error);
      return fail(res, 503, "History catalog is unavailable");
    }
  });

  app.post("/v1/catalog/sync", async (req, res) => {
    const entries =
      isRecord(req.body) && Array.isArray(req.body.entries)
        ? req.body.entries
        : null;
    if (!entries || entries.length > MAX_BATCH_SIZE)
      return fail(res, 400, `entries must contain 1-${MAX_BATCH_SIZE} items`);
    const normalized: HistoryCatalogEntry[] = [];
    for (const entry of entries) {
      if (
        !isRecord(entry) ||
        !isHistoryCategory(entry.category) ||
        typeof entry.sourceTable !== "string" ||
        entry.storageTable !== "history_records" ||
        !Number.isInteger(entry.schemaVersion) ||
        typeof entry.description !== "string"
      ) {
        return fail(res, 400, "Invalid history catalog entry");
      }
      normalized.push({
        category: entry.category,
        sourceTable: entry.sourceTable.trim(),
        storageTable: "history_records",
        schemaVersion: Number(entry.schemaVersion),
        description: entry.description.trim(),
      });
    }
    try {
      return res.json({
        ok: true,
        synced: await store.syncCatalog(normalized),
      });
    } catch (error) {
      console.error("[history-server] catalog sync failed", error);
      return fail(res, 503, "History catalog is unavailable");
    }
  });

  app.get("/v1/vehicles/:vehicleNumber/history-context", async (req, res) => {
    const vehicleNumber = Number(req.params.vehicleNumber);
    const limitPerCategory = Math.min(
      1_000,
      Math.max(1, Number(req.query.limitPerCategory ?? 500) || 500)
    );
    if (!Number.isInteger(vehicleNumber) || vehicleNumber <= 0)
      return fail(res, 400, "vehicleNumber must be a positive integer");
    try {
      return res.json({
        ok: true,
        vehicleNumber,
        asOf: new Date().toISOString(),
        context: await store.vehicleContext(vehicleNumber, limitPerCategory),
      });
    } catch (error) {
      console.error("[history-server] vehicle context read failed", error);
      return fail(res, 503, "History context is unavailable");
    }
  });

  app.get("/health", async (_req, res) => {
    try {
      await store.ping();
      res.json({
        ok: true,
        service: "atv-history-server",
        categories: HISTORY_CATEGORIES,
      });
    } catch {
      res.status(503).json({ ok: false, service: "atv-history-server" });
    }
  });

  app.post("/v1/ingest", async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const recordsValue = body?.records;
    if (
      !Array.isArray(recordsValue) ||
      recordsValue.length < 1 ||
      recordsValue.length > MAX_BATCH_SIZE
    ) {
      return fail(res, 400, `records must contain 1-${MAX_BATCH_SIZE} items`);
    }
    const parsed = recordsValue.map(parseRecord);
    const invalid = parsed.find(item => typeof item === "string");
    if (invalid) return fail(res, 400, invalid as string);
    const batchId =
      typeof body.batchId === "string" && body.batchId.trim()
        ? body.batchId.trim()
        : randomUUID();
    const sourceSystem =
      typeof body.sourceSystem === "string" && body.sourceSystem.trim()
        ? body.sourceSystem.trim()
        : "atv";
    try {
      const result = await store.ingest(
        batchId,
        sourceSystem,
        parsed as HistoryRecordInput[]
      );
      return res
        .status(result.duplicateBatch ? 200 : 201)
        .json({ ok: true, batchId, ...result });
    } catch (error) {
      console.error("[history-server] ingest failed", error);
      return fail(res, 503, "History store is unavailable");
    }
  });

  app.get(
    "/v1/history/:category",
    async (req: Request<{ category: string }>, res) => {
      const category = req.params.category as HistoryCategory;
      if (!isHistoryCategory(category))
        return fail(res, 404, "Unknown history category");
      const limit = Math.min(
        MAX_PAGE_SIZE,
        Math.max(1, Number(req.query.limit ?? 100) || 100)
      );
      const afterId = Math.max(0, Number(req.query.afterId ?? 0) || 0);
      const vehicleNumber =
        req.query.vehicleNumber === undefined
          ? undefined
          : Number(req.query.vehicleNumber);
      if (
        vehicleNumber !== undefined &&
        (!Number.isInteger(vehicleNumber) || vehicleNumber <= 0)
      )
        return fail(res, 400, "vehicleNumber must be a positive integer");
      try {
        const records = await store.list(
          category,
          limit,
          afterId,
          vehicleNumber
        );
        return res.json({
          ok: true,
          category,
          records,
          nextAfterId: records.at(-1)?.id ?? afterId,
          hasMore: records.length === limit,
        });
      } catch (error) {
        console.error("[history-server] read failed", error);
        return fail(res, 503, "History store is unavailable");
      }
    }
  );

  return app;
}
