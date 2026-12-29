-- Nível do jogador e partidas de duplas. Só acrescenta colunas; partidas antigas continuam valendo.
ALTER TABLE "PelejaPlayer" ADD COLUMN "xp" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "PelejaMatch"
  ADD COLUMN "duo" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "cId" UUID,
  ADD COLUMN "dId" UUID,
  ADD COLUMN "trophiesC" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "trophiesD" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "names" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "PelejaMatch_cId_createdAt_idx" ON "PelejaMatch"("cId", "createdAt");
CREATE INDEX "PelejaMatch_dId_createdAt_idx" ON "PelejaMatch"("dId", "createdAt");

ALTER TABLE "PelejaMatch" ADD CONSTRAINT "PelejaMatch_cId_fkey" FOREIGN KEY ("cId") REFERENCES "PelejaPlayer"("userId") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PelejaMatch" ADD CONSTRAINT "PelejaMatch_dId_fkey" FOREIGN KEY ("dId") REFERENCES "PelejaPlayer"("userId") ON DELETE SET NULL ON UPDATE CASCADE;
