-- Maré Brava: mundos persistentes.
CREATE TABLE "MareWorld" (
    "id" UUID NOT NULL,
    "code" VARCHAR(6) NOT NULL,
    "name" VARCHAR(24) NOT NULL,
    "ownerId" UUID,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "pvp" BOOLEAN NOT NULL DEFAULT true,
    "rate" INTEGER NOT NULL DEFAULT 1,
    "wipeDays" INTEGER NOT NULL DEFAULT 0,
    "wipeAt" TIMESTAMP(3),
    "seed" INTEGER NOT NULL,
    "state" JSONB,
    "epoch" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "playedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MareWorld_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MareWorld_code_key" ON "MareWorld"("code");
CREATE INDEX "MareWorld_isPublic_playedAt_idx" ON "MareWorld"("isPublic", "playedAt");
CREATE INDEX "MareWorld_ownerId_idx" ON "MareWorld"("ownerId");

ALTER TABLE "MareWorld" ADD CONSTRAINT "MareWorld_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Mesma regra das demais tabelas (Princípio IV): RLS ligada e sem policies.
ALTER TABLE "MareWorld" ENABLE ROW LEVEL SECURITY;
