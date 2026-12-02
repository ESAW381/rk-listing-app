import { sql } from "./db";
import { PLATFORMS, PLATFORM_INFO, type Platform } from "@/config/business";
import { getSkuView, logEvent, markUploaded } from "./repo";
import { getConnection } from "./connections";
import { etsyWhenMade } from "./platforms/etsy";
import { runUpload, type UploadResult } from "./upload";

/**
 * "Upload all" queue.
 * - server jobs (Etsy, Amazon): the app runs them, one per request, so each stays inside the 5-minute function limit.
 * - extension jobs (1stDibs, Chairish): the Chrome extension in a VA's browser claims them and fills the seller form.
 * A partial unique index allows one active job per SKU+platform, so double clicks can't queue duplicates.
 */
export type JobStatus = "queued" | "running" | "needs_review" | "done" | "failed" | "cancelled";
export type Job = {
  id: number;
  sku: string;
  platform: Platform;
  runner: "server" | "extension";
  status: JobStatus;
  message: string | null;
  url: string | null;
  created_by: string;
  claimed_by: string | null;
  created_at: string;
  finished_at: string | null;
};

export const SERVER_PLATFORMS: Platform[] = ["etsy", "amazon"];
export const EXTENSION_PLATFORMS: Platform[] = ["1stdibs", "chairish"];
const STALE_RUNNING = "15 minutes"; // a job stuck in running this long (closed tab, crashed browser) goes back to the queue

export type EnqueueResult = { queued: number; skipped: { sku: string; platform: Platform; reason: string }[] };

/** Queue every platform that is ready for each SKU. Things that would certainly fail are skipped with a reason instead. */
export async function enqueue(skus: string[], by: string, only?: Platform[]): Promise<EnqueueResult> {
  const platforms = (only ?? PLATFORMS).filter((p) => p !== "wayfair");
  const [etsy, amazon] = await Promise.all([getConnection("etsy"), getConnection("amazon")]);
  const ready: Record<string, string | null> = {
    etsy: etsy.secret?.refreshToken && etsy.meta.shopId ? null : "Etsy isn't connected",
    amazon: amazon.secret?.refreshToken && amazon.meta.sellerId ? (amazon.meta.gtinExempt ? null : "Amazon GTIN exemption not approved yet") : "Amazon isn't connected",
  };
  const res: EnqueueResult = { queued: 0, skipped: [] };
  for (const sku of skus) {
    const v = await getSkuView(sku);
    if (!v) continue;
    for (const p of platforms) {
      const g = v.gates[p];
      if (g.status === "uploaded") continue;
      const skip = (reason: string) => res.skipped.push({ sku, platform: p, reason });
      if (g.status !== "ready") {
        skip(g.reasons[0] ?? g.status);
        continue;
      }
      if (p in ready && ready[p]) {
        skip(ready[p]!);
        continue;
      }
      if (p === "etsy" && !etsyWhenMade(v.rec.circa)) {
        skip("Etsy only takes vintage rugs (20+ years)");
        continue;
      }
      if (!PLATFORM_INFO[p].supportsPriceOnRequest && v.rec.priceOnRequest) {
        skip(`${PLATFORM_INFO[p].label} needs a price (PUP SKU)`);
        continue;
      }
      const runner = SERVER_PLATFORMS.includes(p) ? "server" : "extension";
      const rows = await sql()`
        insert into upload_jobs (sku, platform, runner, created_by) values (${sku}, ${p}, ${runner}, ${by})
        on conflict do nothing returning id`;
      if (rows.length) res.queued++;
    }
  }
  await logEvent(by, "upload_all_queued", skus.length === 1 ? skus[0] : null, { skus: skus.length, queued: res.queued, skipped: res.skipped.length });
  return res;
}

async function requeueStale() {
  // filled but never confirmed (browser closed, VA went home): fail it so it can be retried
  await sql()`update upload_jobs set status = 'failed', message = 'Filled but never confirmed as published; check the site, then Retry or mark it uploaded', finished_at = now()
              where status = 'needs_review' and started_at < now() - interval '6 hours'`;
  await sql()`update upload_jobs set status = 'queued', claimed_by = null, message = 'Retrying (the previous attempt stopped)'
              where status = 'running' and started_at < now() - ${STALE_RUNNING}::interval and attempts < 3`;
  await sql()`update upload_jobs set status = 'failed', message = 'Stopped 3 times; check it by hand', finished_at = now()
              where status = 'running' and started_at < now() - ${STALE_RUNNING}::interval and attempts >= 3`;
}

/** Atomically take the oldest queued job for a runner (SKIP LOCKED: two workers never get the same job). */
export async function claim(runner: "server" | "extension", by: string, platforms?: Platform[]): Promise<Job | null> {
  await requeueStale();
  const list = platforms?.length ? platforms : runner === "server" ? SERVER_PLATFORMS : EXTENSION_PLATFORMS;
  const [job] = await sql()`
    update upload_jobs set status = 'running', claimed_by = ${by}, started_at = now(), attempts = attempts + 1, message = null
    where id = (
      select id from upload_jobs where runner = ${runner} and status = 'queued' and platform = any(${list})
      order by id limit 1 for update skip locked
    )
    returning *`;
  return (job as unknown as Job) ?? null;
}

export async function finish(id: number, status: Exclude<JobStatus, "queued" | "running">, message: string | null, url: string | null) {
  await sql()`update upload_jobs set status = ${status}, message = ${message}, url = ${url}, finished_at = now() where id = ${id}`;
}

/** Run the next server job. Amazon jobs check with Amazon first and only submit if the check passes. */
export async function runNextServerJob(by: string, origin: string): Promise<{ job: Job; result: UploadResult } | null> {
  const job = await claim("server", by);
  if (!job) return null;
  let result: UploadResult;
  try {
    if (job.platform === "amazon") {
      result = await runUpload(job.sku, "amazon", "check", job.created_by, origin);
      if (result.ok && result.canSubmit) result = await runUpload(job.sku, "amazon", "upload", job.created_by, origin);
    } else {
      result = await runUpload(job.sku, job.platform, "upload", job.created_by, origin);
    }
  } catch (e) {
    result = { ok: false, message: (e as Error).message };
  }
  const detail = [result.message, ...(result.problems ?? []), ...(result.issues ?? []).filter((i) => i.severity === "ERROR").map((i) => i.message)]
    .filter(Boolean)
    .join(" · ");
  await finish(job.id, result.ok ? "done" : "failed", detail.slice(0, 2000), result.url ?? null);
  return { job: { ...job, status: result.ok ? "done" : "failed", message: detail, url: result.url ?? null }, result };
}

/** Extension reports back. "done" also records the platform as uploaded, by the VA whose browser did it. */
export async function reportExtensionResult(id: number, by: string, status: "done" | "failed" | "needs_review", url: string | null, message: string | null) {
  const [job] = await sql()`select * from upload_jobs where id = ${id} and runner = 'extension'`;
  if (!job) throw new Error("Job not found");
  if (!["running", "needs_review"].includes(String(job.status))) throw new Error(`Job is already ${job.status}`);
  await finish(id, status, message, url);
  if (status === "done") {
    await markUploaded(String(job.sku), job.platform as Platform, by, url);
    await sql()`update platform_status set source = 'extension', external_state = 'active' where sku = ${String(job.sku)} and platform = ${String(job.platform)}`;
    await logEvent(by, "extension_upload", String(job.sku), { platform: job.platform, url });
  }
  if (status === "needs_review") await sql()`update upload_jobs set finished_at = null where id = ${id}`;
}

export async function cancelJob(id: number, by: string) {
  const rows = await sql()`update upload_jobs set status = 'cancelled', finished_at = now(), message = ${`Cancelled by ${by}`}
                           where id = ${id} and status in ('queued','needs_review','failed') returning id`;
  return rows.length > 0;
}

export async function retryJob(id: number) {
  const rows = await sql()`update upload_jobs set status = 'queued', message = null, claimed_by = null, finished_at = null
                           where id = ${id} and status in ('failed','cancelled') returning id`;
  return rows.length > 0;
}

/** Jobs for a set of SKUs: the latest job per SKU+platform. */
export async function jobsFor(skus: string[]): Promise<Job[]> {
  if (!skus.length) return [];
  const rows = await sql()`
    select distinct on (sku, platform) * from upload_jobs where sku = any(${skus})
    order by sku, platform, id desc`;
  return rows as unknown as Job[];
}
