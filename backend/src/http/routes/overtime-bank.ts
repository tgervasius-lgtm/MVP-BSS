import type { FastifyInstance } from "fastify";
import { AppError } from "../../domain/errors.js";
import type { OvertimeSettlementWrite } from "../../services/contracts.js";
import type { PgOvertimeBankService } from "../../services/pg-overtime-bank-service.js";
import type { Authenticate } from "../app.js";
import { uuidSchema } from "../schema.js";

type WorkerParams = { workerId: string };
const params = { type: "object", additionalProperties: false, required: ["workerId"], properties: { workerId: uuidSchema } };

export function registerOvertimeBankRoutes(app: FastifyInstance, authenticate: Authenticate, bank?: PgOvertimeBankService): void {
  app.get<{ Params: WorkerParams }>("/api/v1/workers/:workerId/overtime-bank", {
    config: { rateLimit: { max: 60, timeWindow: "1 minute" } }, schema: { params }
  }, async (request) => {
    const { actor } = await authenticate(request);
    if (!bank) throw new AppError("NOT_FOUND", "Konto prekovremenih nije dostupno.");
    return bank.read(actor, request.params.workerId, request.id);
  });

  app.post<{ Params: WorkerParams; Body: OvertimeSettlementWrite }>("/api/v1/workers/:workerId/overtime-settlements", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    schema: {
      params,
      body: {
        type: "object", additionalProperties: false, required: ["approvalReference", "minutes", "disposition"],
        properties: {
          approvalReference: { type: "string", minLength: 3, maxLength: 100 },
          minutes: { type: "integer", minimum: 1, maximum: 525600 },
          disposition: { type: "string", enum: ["time_off", "paid"] }
        }
      }
    }
  }, async (request) => {
    const { actor } = await authenticate(request);
    if (!bank) throw new AppError("NOT_FOUND", "Konto prekovremenih nije dostupno.");
    return bank.record(actor, request.params.workerId, request.body, request.id);
  });
}
