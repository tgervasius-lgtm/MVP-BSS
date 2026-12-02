import type { FastifyInstance } from "fastify";
import { AppError } from "../../domain/errors.js";
import { requireRole } from "../../security/rbac.js";
import type { PgWebAttendanceService, WebAttendanceWrite } from "../../services/pg-web-attendance-service.js";
import type { Authenticate } from "../app.js";
import { uuidSchema } from "../schema.js";

export function registerWebAttendanceRoutes(app: FastifyInstance, authenticate: Authenticate, service?: PgWebAttendanceService) {
  app.get<{ Querystring: { requestKey?: string } }>("/api/v1/me/web-attendance", {
    config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    schema: {
      querystring: { type: "object", additionalProperties: false, properties: { requestKey: uuidSchema } }
    }
  }, async (request) => {
    const { actor } = await authenticate(request);
    requireRole(actor, ["worker"]);
    return service ? service.status(actor, request.query.requestKey, request.id) : { enabled: false, receipt: null };
  });

  app.post<{ Body: WebAttendanceWrite; Headers: { "idempotency-key": string } }>("/api/v1/me/web-attendance", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    schema: {
      headers: { type: "object", required: ["idempotency-key"], properties: { "idempotency-key": uuidSchema } },
      body: {
        type: "object", additionalProperties: false, required: ["eventType", "expectedWorkDate", "expectedBinding"],
        properties: {
          eventType: { type: "string", enum: ["check_in", "check_out"] },
          expectedWorkDate: { type: "string", format: "date" },
          expectedBinding: { type: "string", pattern: "^[0-9a-f]{64}$" }
        }
      }
    }
  }, async (request) => {
    const { actor } = await authenticate(request);
    requireRole(actor, ["worker"]);
    if (!service) throw new AppError("FORBIDDEN", "Web evidencija nije dostupna.");
    return service.write(actor, request.body, request.headers["idempotency-key"], request.id);
  });
}
