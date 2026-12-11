START TRANSACTION;

ALTER TABLE "DiagnosisRecords" ADD "ExpertDiseaseId" integer;

ALTER TABLE "DiagnosisRecords" ADD "ExpertVerdict" character varying(16);

CREATE TABLE "VisionInferenceLogs" (
    "Id" uuid NOT NULL,
    "CreatedAt" timestamp with time zone NOT NULL,
    "UserId" uuid,
    "Outcome" character varying(24) NOT NULL,
    "Top1ClassCode" character varying(100),
    "Confidence" real,
    "EnergyScore" real,
    "VegetationRatio" real,
    "ConfusionGroup" character varying(100),
    "ModelVersion" character varying(64),
    "InferenceMs" integer,
    "TotalMs" integer NOT NULL,
    "ImageBytes" integer,
    "DiagnosisRecordId" uuid,
    "ErrorCode" character varying(64),
    CONSTRAINT "PK_VisionInferenceLogs" PRIMARY KEY ("Id"),
    CONSTRAINT "CK_VisionInferenceLogs_Outcome" CHECK ("Outcome" IN ('CONFIDENT', 'UNCERTAIN', 'OOD', 'INVALID_IMAGE', 'AI_UNAVAILABLE', 'STORAGE_ERROR', 'INTERNAL_ERROR'))
);

CREATE INDEX "IX_DiagnosisRecords_ExpertDiseaseId" ON "DiagnosisRecords" ("ExpertDiseaseId");

ALTER TABLE "DiagnosisRecords" ADD CONSTRAINT "CK_DiagnosisRecords_ExpertVerdict" CHECK ("ExpertVerdict" IS NULL OR "ExpertVerdict" IN ('CORRECT', 'INCORRECT', 'INCONCLUSIVE'));

CREATE INDEX "IX_VisionInferenceLogs_CreatedAt" ON "VisionInferenceLogs" ("CreatedAt" DESC);

CREATE INDEX "IX_VisionInferenceLogs_DiagnosisRecordId" ON "VisionInferenceLogs" ("DiagnosisRecordId");

CREATE INDEX "IX_VisionInferenceLogs_Outcome_CreatedAt" ON "VisionInferenceLogs" ("Outcome", "CreatedAt");

ALTER TABLE "DiagnosisRecords" ADD CONSTRAINT "FK_DiagnosisRecords_Diseases_ExpertDiseaseId" FOREIGN KEY ("ExpertDiseaseId") REFERENCES "Diseases" ("Id") ON DELETE RESTRICT;

INSERT INTO "__EFMigrationsHistory" ("MigrationId", "ProductVersion")
VALUES ('20261211151310_AddVisionInferenceLogs', '8.0.11');

COMMIT;

