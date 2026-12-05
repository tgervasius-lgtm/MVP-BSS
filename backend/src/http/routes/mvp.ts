import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AppError, requireRevision } from "../../domain/errors.js";
import { requireDepartmentScope, requirePermission, requireRole } from "../../security/rbac.js";
import type {
  AttendanceStatus,
  AttendanceRecalculationWrite,
  CorrectionRequestWrite,
  DeviceRequestProof,
  LeaveRequestWrite,
  MvpService,
  ReportExportWrite,
  RequestStatus,
  TerminalEventBatchWrite,
  TerminalEventReconciliationWrite,
  TerminalCredentialRotationWrite,
  TerminalHeartbeatWrite,
  TerminalPairWrite
} from "../../services/contracts.js";
import type { Authenticate } from "../app.js";
import { paginationSchema, revisionHeaderSchema, uuidSchema } from "../schema.js";

type Dependencies = Readonly<{ mvpService: MvpService; authenticate: Authenticate; coveredLeaveEnabled?: boolean }>;

const uuid = uuidSchema;
const idParams = (name: string) => ({
  type: "object",
  additionalProperties: false,
  required: [name],
  properties: { [name]: uuid }
});
const revisionHeader = revisionHeaderSchema;
const pagination = paginationSchema;
const dateRange = {
  from: { type: "string", format: "date" },
  to: { type: "string", format: "date" }
} as const;
const requestStatuses = ["pending", "approved", "rejected", "cancelled"] as const;
const attendanceStatuses = ["active", "complete", "late", "incomplete", "corrected"] as const;
const reportTypes = ["monthly_summary", "attendance_journal", "exceptions", "approved_absences", "correction_log"] as const;
const readRateLimit = { max: 120, timeWindow: "1 minute" } as const;
const writeRateLimit = { max: 60, timeWindow: "1 minute" } as const;
const decisionRateLimit = { max: 30, timeWindow: "1 minute" } as const;
const reportReadRateLimit = { max: 60, timeWindow: "1 minute" } as const;
const reportGenerateRateLimit = { max: 10, timeWindow: "1 minute" } as const;
const administrationRateLimit = { max: 30, timeWindow: "1 minute" } as const;
const deviceAdministrationRateLimit = { max: 20, timeWindow: "1 minute" } as const;

function etag(reply: FastifyReply, revision: string): void {
  reply.header("ETag", `"${revision}"`);
}

function deviceProof(request: FastifyRequest): DeviceRequestProof {
  const terminalId = request.headers["x-bss-device-id"];
  const timestamp = request.headers["x-bss-timestamp"];
  const nonce = request.headers["x-bss-nonce"];
  const signature = request.headers["x-bss-signature"];
  if ([terminalId, timestamp, nonce, signature].some((value) => typeof value !== "string")) {
    throw new Error("Device headers were not validated");
  }
  if (!("rawBody" in request) || !Buffer.isBuffer(request.rawBody)) {
    throw new AppError("UNAUTHENTICATED", "Izvorno tijelo terminalskog zahtjeva nije dostupno.");
  }
  return {
    terminalId: terminalId as string,
    timestamp: timestamp as string,
    nonce: nonce as string,
    signature: signature as string,
    method: request.method,
    path: request.url.split("?")[0] ?? request.url,
    rawBody: request.rawBody
  };
}

const deviceHeaders = {
  type: "object",
  required: ["x-bss-device-id", "x-bss-timestamp", "x-bss-nonce", "x-bss-signature"],
  properties: {
    "x-bss-device-id": uuid,
    "x-bss-timestamp": { type: "string", format: "date-time" },
    "x-bss-nonce": { type: "string", minLength: 22, maxLength: 128 },
    "x-bss-signature": { type: "string", pattern: "^[a-f0-9]{64}$" }
  }
} as const;

export async function registerMvpRoutes(app: FastifyInstance, dependencies: Dependencies): Promise<void> {
  const { mvpService: service, authenticate } = dependencies;

  app.get<{ Querystring: { from: string; to: string } }>(
    "/api/v1/approved-leave-calendar",
    {
      config: { rateLimit: readRateLimit },
      schema: {
        querystring: { type: "object", additionalProperties: false, required: ["from", "to"], properties: dateRange }
      }
    },
    async (request) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "leave", "read");
      return service.listApprovedLeaveCalendar(actor, request.query);
    }
  );

  app.post<{
    Params: { attendanceEventId: string };
    Body: TerminalEventReconciliationWrite;
  }>(
    "/api/v1/attendance-events/:attendanceEventId/reconciliation",
    {
      config: { rateLimit: decisionRateLimit },
      schema: {
        params: idParams("attendanceEventId"),
        body: {
          type: "object", additionalProperties: false, required: ["resolution", "reason"],
          properties: {
            resolution: { type: "string", enum: ["accepted", "rejected"] },
            reason: { type: "string", minLength: 3, maxLength: 1000 }
          }
        }
      }
    },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "attendance", "write");
      requireRole(actor, ["admin"]);
      return reply.status(201).send(await service.resolveTerminalEventReconciliation(
        actor,
        request.params.attendanceEventId,
        request.body,
        request.id
      ));
    }
  );

  app.get<{
    Querystring: { from: string; to: string; departmentId?: string; workerId?: string; attendanceStatus?: AttendanceStatus; cursor?: string; limit?: number };
  }>(
    "/api/v1/attendance",
    {
      config: { rateLimit: readRateLimit },
      schema: {
        querystring: {
          type: "object", additionalProperties: false, required: ["from", "to"],
          properties: { ...dateRange, departmentId: uuid, workerId: uuid, attendanceStatus: { type: "string", enum: attendanceStatuses }, ...pagination }
        }
      }
    },
    async (request) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "attendance", "read");
      requireRole(actor, ["admin", "manager"]);
      if (request.query.departmentId && actor.role === "manager") requireDepartmentScope(actor, request.query.departmentId);
      return service.listAttendance(actor, { ...request.query, limit: request.query.limit ?? 50 });
    }
  );

  app.get<{ Params: { workerId: string }; Querystring: { from: string; to: string; cursor?: string; limit?: number } }>(
    "/api/v1/workers/:workerId/attendance",
    {
      config: { rateLimit: readRateLimit },
      schema: {
        params: idParams("workerId"),
        querystring: { type: "object", additionalProperties: false, required: ["from", "to"], properties: { ...dateRange, ...pagination } }
      }
    },
    async (request) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "attendance", "read");
      return service.getWorkerAttendance(actor, request.params.workerId, { ...request.query, limit: request.query.limit ?? 50 });
    }
  );

  app.post<{
    Params: { attendanceDayId: string };
    Headers: { "if-match": string };
    Body: AttendanceRecalculationWrite;
  }>(
    "/api/v1/attendance/:attendanceDayId/recalculations",
    {
      config: { rateLimit: decisionRateLimit },
      schema: {
        params: idParams("attendanceDayId"),
        headers: revisionHeader,
        body: {
          type: "object", additionalProperties: false, required: ["calculationVersion", "reason"],
          properties: {
            calculationVersion: { type: "string", enum: ["attendance-v1"] },
            reason: { type: "string", minLength: 3, maxLength: 1000 }
          }
        }
      }
    },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "attendance", "write");
      requireRole(actor, ["admin"]);
      const result = await service.recalculateAttendanceDay(
        actor,
        request.params.attendanceDayId,
        request.body,
        requireRevision(request.headers["if-match"]),
        request.id
      );
      etag(reply, result.after.revision);
      return result;
    }
  );

  app.get<{
    Querystring: { from: string; to: string; departmentId?: string; leaveStatus?: RequestStatus; cursor?: string; limit?: number };
  }>(
    "/api/v1/leave-requests",
    {
      config: { rateLimit: readRateLimit },
      schema: {
        querystring: {
          type: "object", additionalProperties: false, required: ["from", "to"],
          properties: { ...dateRange, departmentId: uuid, leaveStatus: { type: "string", enum: requestStatuses }, ...pagination }
        }
      }
    },
    async (request) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "leave", "read");
      if (request.query.departmentId && actor.role === "manager") requireDepartmentScope(actor, request.query.departmentId);
      const result = await service.listLeaveRequests(actor, { ...request.query, limit: request.query.limit ?? 50 });
      return dependencies.coveredLeaveEnabled && actor.role !== "accountant" ? { ...result, coveredLeaveRequests: true } : result;
    }
  );

  app.post<{ Body: LeaveRequestWrite }>(
    "/api/v1/leave-requests",
    {
      config: { rateLimit: writeRateLimit },
      schema: {
        body: {
          type: "object", additionalProperties: false, required: ["typeCode", "startDate", "endDate"],
          properties: {
            typeCode: { type: "string", enum: ["annual_leave", "paid_leave", "unpaid_leave", "free_day", "overtime_time_off"] },
            startDate: { type: "string", format: "date" }, endDate: { type: "string", format: "date" },
            overtimeMinutes: { type: "integer", minimum: 1, maximum: 1440 },
            note: { type: "string", maxLength: 1000 }
          }
        }
      }
    },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "leave", "write");
      requireRole(actor, ["worker"]);
      const result = await service.createLeaveRequest(actor, request.body, request.id);
      etag(reply, result.revision);
      return reply.status(201).send(result);
    }
  );

  const decisionBody = {
    type: "object", additionalProperties: false, properties: { note: { type: "string", maxLength: 1000 } }
  } as const;
  const requiredDecisionBody = {
    type: "object", additionalProperties: false, required: ["note"], properties: { note: { type: "string", minLength: 2, maxLength: 1000 } }
  } as const;

  app.post<{ Params: { requestId: string }; Headers: { "if-match": string }; Body: { note?: string } }>(
    "/api/v1/leave-requests/:requestId/approve",
    { config: { rateLimit: decisionRateLimit }, schema: { params: idParams("requestId"), headers: revisionHeader, body: decisionBody } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "leave", "write");
      requireRole(actor, ["admin", "manager"]);
      const result = await service.approveLeaveRequest(actor, request.params.requestId, requireRevision(request.headers["if-match"]), request.body.note, request.id);
      etag(reply, result.revision);
      return result;
    }
  );

  app.post<{ Params: { requestId: string }; Headers: { "if-match": string }; Body: { note: string } }>(
    "/api/v1/leave-requests/:requestId/reject",
    { config: { rateLimit: decisionRateLimit }, schema: { params: idParams("requestId"), headers: revisionHeader, body: requiredDecisionBody } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "leave", "write");
      requireRole(actor, ["admin", "manager"]);
      const result = await service.rejectLeaveRequest(actor, request.params.requestId, requireRevision(request.headers["if-match"]), request.body.note, request.id);
      etag(reply, result.revision);
      return result;
    }
  );

  app.post<{ Params: { requestId: string }; Headers: { "if-match": string } }>(
    "/api/v1/leave-requests/:requestId/cancel",
    { config: { rateLimit: writeRateLimit }, schema: { params: idParams("requestId"), headers: revisionHeader } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "leave", "write");
      requireRole(actor, ["worker"]);
      const result = await service.cancelOwnLeaveRequest(actor, request.params.requestId, requireRevision(request.headers["if-match"]), request.id);
      etag(reply, result.revision);
      return result;
    }
  );

  app.post<{ Params: { requestId: string }; Headers: { "if-match": string }; Body: { note: string } }>(
    "/api/v1/leave-requests/:requestId/revoke-overtime",
    { config: { rateLimit: decisionRateLimit }, schema: { params: idParams("requestId"), headers: revisionHeader, body: requiredDecisionBody } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "leave", "write");
      requireRole(actor, ["admin", "manager"]);
      if (!service.revokeOvertimeLeaveRequest) throw new AppError("NOT_FOUND", "Opoziv prekovremenih nije dostupan.");
      const result = await service.revokeOvertimeLeaveRequest(
        actor, request.params.requestId, requireRevision(request.headers["if-match"]), request.body.note, request.id
      );
      etag(reply, result.revision);
      return result;
    }
  );

  app.get<{ Querystring: { from: string; to: string; correctionStatus?: RequestStatus; cursor?: string; limit?: number } }>(
    "/api/v1/correction-requests",
    {
      config: { rateLimit: readRateLimit },
      schema: {
        querystring: { type: "object", additionalProperties: false, required: ["from", "to"], properties: { ...dateRange, correctionStatus: { type: "string", enum: requestStatuses }, ...pagination } }
      }
    },
    async (request) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "corrections", "read");
      return service.listCorrectionRequests(actor, { ...request.query, limit: request.query.limit ?? 50 });
    }
  );

  app.post<{ Body: CorrectionRequestWrite }>(
    "/api/v1/correction-requests",
    {
      config: { rateLimit: writeRateLimit },
      schema: {
        body: {
          type: "object", additionalProperties: false, required: ["attendanceDayId", "newCheckIn", "newCheckOut", "reason"],
          properties: { attendanceDayId: uuid, newCheckIn: { type: "string", format: "date-time" }, newCheckOut: { type: "string", format: "date-time" }, reason: { type: "string", minLength: 3, maxLength: 1000 } }
        }
      }
    },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "corrections", "write");
      requireRole(actor, ["worker"]);
      const result = await service.createCorrectionRequest(actor, request.body, request.id);
      etag(reply, result.revision);
      return reply.status(201).send(result);
    }
  );

  app.post<{ Params: { requestId: string }; Headers: { "if-match": string }; Body: { note?: string } }>(
    "/api/v1/correction-requests/:requestId/approve",
    { config: { rateLimit: decisionRateLimit }, schema: { params: idParams("requestId"), headers: revisionHeader, body: decisionBody } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "corrections", "write");
      requireRole(actor, ["admin", "manager"]);
      const result = await service.approveCorrectionRequest(actor, request.params.requestId, requireRevision(request.headers["if-match"]), request.body.note, request.id);
      etag(reply, result.request.revision);
      return result;
    }
  );

  app.post<{ Params: { requestId: string }; Headers: { "if-match": string }; Body: { note: string } }>(
    "/api/v1/correction-requests/:requestId/reject",
    { config: { rateLimit: decisionRateLimit }, schema: { params: idParams("requestId"), headers: revisionHeader, body: requiredDecisionBody } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "corrections", "write");
      requireRole(actor, ["admin", "manager"]);
      const result = await service.rejectCorrectionRequest(actor, request.params.requestId, requireRevision(request.headers["if-match"]), request.body.note, request.id);
      etag(reply, result.revision);
      return result;
    }
  );

  app.post<{ Params: { requestId: string }; Headers: { "if-match": string } }>(
    "/api/v1/correction-requests/:requestId/cancel",
    { config: { rateLimit: writeRateLimit }, schema: { params: idParams("requestId"), headers: revisionHeader } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "corrections", "write");
      requireRole(actor, ["worker"]);
      const result = await service.cancelOwnCorrectionRequest(actor, request.params.requestId, requireRevision(request.headers["if-match"]), request.id);
      etag(reply, result.revision);
      return result;
    }
  );

  app.get<{ Querystring: { cursor?: string; limit?: number } }>(
    "/api/v1/report-exports",
    { config: { rateLimit: reportReadRateLimit }, schema: { querystring: { type: "object", additionalProperties: false, properties: pagination } } },
    async (request) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "reports", "read");
      return service.listReportExports(actor, request.query.cursor, request.query.limit ?? 50);
    }
  );

  app.post<{ Body: ReportExportWrite }>(
    "/api/v1/report-exports",
    {
      config: { rateLimit: reportGenerateRateLimit },
      schema: {
        body: {
          type: "object", additionalProperties: false, required: ["reportType", "format", "periodFrom", "periodTo"],
          properties: {
            reportType: { type: "string", enum: reportTypes }, format: { type: "string", enum: ["csv", "xlsx", "pdf"] },
            periodFrom: { type: "string", format: "date" }, periodTo: { type: "string", format: "date" },
            departmentId: { anyOf: [uuid, { type: "null" }] }, workerId: { anyOf: [uuid, { type: "null" }] },
            attendanceStatus: { anyOf: [{ type: "string", enum: attendanceStatuses }, { type: "null" }] },
            periodVersionId: { anyOf: [uuid, { type: "null" }] }
          }
        }
      }
    },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "reports", "write");
      if (request.body.departmentId && actor.role === "manager") requireDepartmentScope(actor, request.body.departmentId);
      return reply.status(202).send(await service.createReportExport(actor, request.body, request.id));
    }
  );

  app.get<{ Params: { exportId: string } }>(
    "/api/v1/report-exports/:exportId",
    { config: { rateLimit: reportReadRateLimit }, schema: { params: idParams("exportId") } },
    async (request) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "reports", "read");
      return service.getReportExport(actor, request.params.exportId);
    }
  );

  app.get<{ Params: { exportId: string } }>(
    "/api/v1/report-exports/:exportId/verification",
    { config: { rateLimit: reportReadRateLimit }, schema: { params: idParams("exportId") } },
    async (request) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "reports", "read");
      return service.verifyReportExport(actor, request.params.exportId);
    }
  );

  app.get<{ Params: { exportId: string } }>(
    "/api/v1/report-exports/:exportId/download",
    { config: { rateLimit: reportReadRateLimit }, schema: { params: idParams("exportId") } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "reports", "read");
      const artifact = await service.downloadReportExport(actor, request.params.exportId);
      reply.header("Content-Type", artifact.mimeType);
      reply.header("Content-Disposition", `attachment; filename="${artifact.fileName.replaceAll('"', '')}"`);
      reply.header("Content-Length", artifact.content.length);
      reply.header("X-Content-SHA256", artifact.checksumSha256);
      return reply.send(artifact.content);
    }
  );

  app.get<{
    Querystring: { from: string; to: string; module?: string; entityId?: string; cursor?: string; limit?: number };
  }>(
    "/api/v1/audit-events",
    {
      config: { rateLimit: administrationRateLimit },
      schema: {
        querystring: { type: "object", additionalProperties: false, required: ["from", "to"], properties: { ...dateRange, module: { type: "string", maxLength: 80 }, entityId: uuid, ...pagination } }
      }
    },
    async (request) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "audit", "read");
      return service.listAuditEvents(actor, { ...request.query, limit: request.query.limit ?? 50 });
    }
  );

  app.get("/api/v1/terminals", { config: { rateLimit: deviceAdministrationRateLimit } }, async (request) => {
    const { actor } = await authenticate(request);
    requirePermission(actor, "terminals", "read");
    return service.listTerminals(actor);
  });

  app.post<{ Body: TerminalPairWrite }>(
    "/api/v1/terminals/pair",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: {
        body: {
          type: "object", additionalProperties: false, required: ["activationCode", "name", "location"],
          properties: { activationCode: { type: "string", minLength: 8, maxLength: 256 }, name: { type: "string", minLength: 2, maxLength: 120 }, location: { type: "string", minLength: 2, maxLength: 160 } }
        }
      }
    },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "terminals", "write");
      return reply.status(201).send(await service.pairTerminal(actor, request.body, request.id));
    }
  );

  app.post<{ Params: { terminalId: string }; Headers: { "if-match": string } }>(
    "/api/v1/terminals/:terminalId/revoke",
    { config: { rateLimit: deviceAdministrationRateLimit }, schema: { params: idParams("terminalId"), headers: revisionHeader } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "terminals", "write");
      const result = await service.revokeTerminal(actor, request.params.terminalId, requireRevision(request.headers["if-match"]), request.id);
      etag(reply, result.revision);
      return result;
    }
  );

  app.post<{ Params: { terminalId: string }; Headers: { "if-match": string }; Body: TerminalCredentialRotationWrite }>(
    "/api/v1/terminals/:terminalId/credentials/rotate",
    { config: { rateLimit: deviceAdministrationRateLimit }, schema: {
      params: idParams("terminalId"), headers: revisionHeader,
      body: { type: "object", additionalProperties: false, required: ["reason"],
        properties: { reason: { type: "string", enum: ["normal_rotation", "suspected_compromise"] } } }
    } },
    async (request, reply) => {
      const { actor } = await authenticate(request);
      requirePermission(actor, "terminals", "write");
      requireRole(actor, ["admin"]);
      const result = await service.rotateTerminalCredential(
        actor,
        request.params.terminalId,
        request.body,
        requireRevision(request.headers["if-match"]),
        request.id
      );
      etag(reply, result.terminal.revision);
      return result;
    }
  );

  app.post<{ Body: TerminalEventBatchWrite }>(
    "/api/v1/terminal/v1/events/batch",
    {
      config: { rawBody: true, rateLimit: { max: 120, timeWindow: "1 minute" } },
      schema: {
        headers: deviceHeaders,
        body: {
          type: "object", additionalProperties: false, required: ["batchId", "sentAt", "events"],
          properties: {
            batchId: uuid, sentAt: { type: "string", format: "date-time" },
            events: {
              type: "array", minItems: 1, maxItems: 500,
              items: {
                type: "object", additionalProperties: false,
                required: ["acknowledgementKeyId", "acknowledgementKeyVersion", "deviceEventId", "sequence", "occurredAt", "eventType", "cardUidHash", "deviceClockOffsetSeconds", "clockStatus", "acknowledgedAt", "acknowledgementSignature"],
                properties: {
                  acknowledgementKeyId: uuid,
                  acknowledgementKeyVersion: { type: "integer", minimum: 1, maximum: 2147483647 },
                  deviceEventId: uuid, sequence: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, occurredAt: { type: "string", format: "date-time" },
                  eventType: { type: "string", enum: ["check_in", "check_out"] },
                  cardUidHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
                  deviceClockOffsetSeconds: { type: "integer", minimum: -86400, maximum: 86400 },
                  clockStatus: { type: "string", enum: ["trusted", "uncertain"] },
                  acknowledgedAt: { type: "string", format: "date-time" },
                  acknowledgementSignature: { type: "string", pattern: "^[a-f0-9]{64}$" }
                }
              }
            }
          }
        }
      }
    },
    async (request) => service.ingestTerminalEventBatch(deviceProof(request), request.body, request.id)
  );

  app.post<{ Body: TerminalHeartbeatWrite }>(
    "/api/v1/terminal/v1/heartbeat",
    {
      config: { rawBody: true, rateLimit: { max: 120, timeWindow: "1 minute" } },
      schema: {
        headers: deviceHeaders,
        body: {
          type: "object", additionalProperties: false, required: ["sentAt", "sequence", "queueDepth", "softwareVersion"],
          properties: {
            sentAt: { type: "string", format: "date-time" }, sequence: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
            queueDepth: { type: "integer", minimum: 0, maximum: 2_147_483_647 }, softwareVersion: { type: "string", minLength: 1, maxLength: 64 },
            deviceClockOffsetSeconds: { type: "integer", minimum: -86400, maximum: 86400 }
          }
        }
      }
    },
    async (request, reply) => {
      await service.terminalHeartbeat(deviceProof(request), request.body, request.id);
      return reply.status(204).send();
    }
  );
}
