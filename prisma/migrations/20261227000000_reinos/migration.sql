-- Reinos da Mata: vilas, clãs, guerras, batalhas, chat e temporadas.
-- CreateEnum
CREATE TYPE "ReinosClanAccess" AS ENUM ('OPEN', 'REQUEST', 'CLOSED');

-- CreateEnum
CREATE TYPE "ReinosRole" AS ENUM ('LEADER', 'ELDER', 'MEMBER');

-- CreateEnum
CREATE TYPE "ReinosBattleKind" AS ENUM ('RAID', 'WAR');

-- CreateTable
CREATE TABLE "ReinosVillage" (
    "userId" UUID NOT NULL,
    "tag" CHAR(7) NOT NULL,
    "amber" INTEGER NOT NULL,
    "sap" INTEGER NOT NULL,
    "moon" INTEGER NOT NULL DEFAULT 0,
    "crystals" INTEGER NOT NULL,
    "xp" INTEGER NOT NULL DEFAULT 0,
    "trophies" INTEGER NOT NULL DEFAULT 0,
    "best" INTEGER NOT NULL DEFAULT 0,
    "tree" INTEGER NOT NULL DEFAULT 1,
    "state" JSONB NOT NULL,
    "shieldUntil" TIMESTAMP(3),
    "lockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReinosVillage_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "ReinosClan" (
    "id" UUID NOT NULL,
    "name" VARCHAR(20) NOT NULL,
    "description" VARCHAR(140) NOT NULL,
    "icon" VARCHAR(12) NOT NULL,
    "color" VARCHAR(12) NOT NULL,
    "access" "ReinosClanAccess" NOT NULL,
    "xp" INTEGER NOT NULL DEFAULT 0,
    "warWins" INTEGER NOT NULL DEFAULT 0,
    "warSearchSince" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReinosClan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReinosClanMember" (
    "userId" UUID NOT NULL,
    "clanId" UUID NOT NULL,
    "role" "ReinosRole" NOT NULL DEFAULT 'MEMBER',
    "donated" INTEGER NOT NULL DEFAULT 0,
    "received" INTEGER NOT NULL DEFAULT 0,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReinosClanMember_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "ReinosClanRequest" (
    "clanId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReinosClanRequest_pkey" PRIMARY KEY ("clanId","userId")
);

-- CreateTable
CREATE TABLE "ReinosDonation" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "clanId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReinosDonation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReinosMessage" (
    "id" UUID NOT NULL,
    "clanId" UUID,
    "userId" UUID NOT NULL,
    "text" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReinosMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReinosNotice" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "text" VARCHAR(200) NOT NULL,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReinosNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReinosFriendship" (
    "fromId" UUID NOT NULL,
    "toId" UUID NOT NULL,
    "accepted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReinosFriendship_pkey" PRIMARY KEY ("fromId","toId")
);

-- CreateTable
CREATE TABLE "ReinosBattle" (
    "id" UUID NOT NULL,
    "kind" "ReinosBattleKind" NOT NULL,
    "attackerId" UUID NOT NULL,
    "defenderId" UUID,
    "warId" UUID,
    "warSlot" INTEGER,
    "opponent" JSONB NOT NULL,
    "commands" JSONB NOT NULL DEFAULT '[]',
    "result" JSONB,
    "stars" INTEGER NOT NULL DEFAULT 0,
    "destruction" INTEGER NOT NULL DEFAULT 0,
    "defenderTrophies" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ReinosBattle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReinosWar" (
    "id" UUID NOT NULL,
    "clanAId" UUID,
    "clanBId" UUID,
    "sideA" JSONB NOT NULL,
    "sideB" JSONB NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "settledAt" TIMESTAMP(3),
    "starsA" INTEGER NOT NULL DEFAULT 0,
    "starsB" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ReinosWar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReinosSeasonScore" (
    "userId" UUID NOT NULL,
    "seasonKey" CHAR(7) NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "prize" INTEGER,

    CONSTRAINT "ReinosSeasonScore_pkey" PRIMARY KEY ("userId","seasonKey")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReinosVillage_tag_key" ON "ReinosVillage"("tag");

-- CreateIndex
CREATE INDEX "ReinosVillage_trophies_idx" ON "ReinosVillage"("trophies" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ReinosClan_name_key" ON "ReinosClan"("name");

-- CreateIndex
CREATE INDEX "ReinosClan_warSearchSince_idx" ON "ReinosClan"("warSearchSince");

-- CreateIndex
CREATE INDEX "ReinosClanMember_clanId_idx" ON "ReinosClanMember"("clanId");

-- CreateIndex
CREATE INDEX "ReinosClanRequest_userId_idx" ON "ReinosClanRequest"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ReinosDonation_userId_key" ON "ReinosDonation"("userId");

-- CreateIndex
CREATE INDEX "ReinosDonation_clanId_idx" ON "ReinosDonation"("clanId");

-- CreateIndex
CREATE INDEX "ReinosMessage_clanId_createdAt_idx" ON "ReinosMessage"("clanId", "createdAt");

-- CreateIndex
CREATE INDEX "ReinosNotice_userId_createdAt_idx" ON "ReinosNotice"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ReinosFriendship_toId_idx" ON "ReinosFriendship"("toId");

-- CreateIndex
CREATE INDEX "ReinosBattle_attackerId_startedAt_idx" ON "ReinosBattle"("attackerId", "startedAt");

-- CreateIndex
CREATE INDEX "ReinosBattle_defenderId_startedAt_idx" ON "ReinosBattle"("defenderId", "startedAt");

-- CreateIndex
CREATE INDEX "ReinosBattle_warId_idx" ON "ReinosBattle"("warId");

-- CreateIndex
CREATE INDEX "ReinosBattle_finishedAt_idx" ON "ReinosBattle"("finishedAt");

-- CreateIndex
CREATE INDEX "ReinosWar_clanAId_startedAt_idx" ON "ReinosWar"("clanAId", "startedAt");

-- CreateIndex
CREATE INDEX "ReinosWar_clanBId_startedAt_idx" ON "ReinosWar"("clanBId", "startedAt");

-- CreateIndex
CREATE INDEX "ReinosWar_settledAt_endsAt_idx" ON "ReinosWar"("settledAt", "endsAt");

-- CreateIndex
CREATE INDEX "ReinosSeasonScore_seasonKey_points_idx" ON "ReinosSeasonScore"("seasonKey", "points" DESC);

-- AddForeignKey
ALTER TABLE "ReinosVillage" ADD CONSTRAINT "ReinosVillage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosClanMember" ADD CONSTRAINT "ReinosClanMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ReinosVillage"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosClanMember" ADD CONSTRAINT "ReinosClanMember_clanId_fkey" FOREIGN KEY ("clanId") REFERENCES "ReinosClan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosClanRequest" ADD CONSTRAINT "ReinosClanRequest_clanId_fkey" FOREIGN KEY ("clanId") REFERENCES "ReinosClan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosClanRequest" ADD CONSTRAINT "ReinosClanRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ReinosVillage"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosDonation" ADD CONSTRAINT "ReinosDonation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ReinosVillage"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosDonation" ADD CONSTRAINT "ReinosDonation_clanId_fkey" FOREIGN KEY ("clanId") REFERENCES "ReinosClan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosMessage" ADD CONSTRAINT "ReinosMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ReinosVillage"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosMessage" ADD CONSTRAINT "ReinosMessage_clanId_fkey" FOREIGN KEY ("clanId") REFERENCES "ReinosClan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosNotice" ADD CONSTRAINT "ReinosNotice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ReinosVillage"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosFriendship" ADD CONSTRAINT "ReinosFriendship_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "ReinosVillage"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosFriendship" ADD CONSTRAINT "ReinosFriendship_toId_fkey" FOREIGN KEY ("toId") REFERENCES "ReinosVillage"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosBattle" ADD CONSTRAINT "ReinosBattle_attackerId_fkey" FOREIGN KEY ("attackerId") REFERENCES "ReinosVillage"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosBattle" ADD CONSTRAINT "ReinosBattle_defenderId_fkey" FOREIGN KEY ("defenderId") REFERENCES "ReinosVillage"("userId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosBattle" ADD CONSTRAINT "ReinosBattle_warId_fkey" FOREIGN KEY ("warId") REFERENCES "ReinosWar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosWar" ADD CONSTRAINT "ReinosWar_clanAId_fkey" FOREIGN KEY ("clanAId") REFERENCES "ReinosClan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosWar" ADD CONSTRAINT "ReinosWar_clanBId_fkey" FOREIGN KEY ("clanBId") REFERENCES "ReinosClan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReinosSeasonScore" ADD CONSTRAINT "ReinosSeasonScore_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ReinosVillage"("userId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Recursos nunca negativos, mesmo com bug na aplicação.
ALTER TABLE "ReinosVillage" ADD CONSTRAINT "ReinosVillage_wallet_nonnegative"
  CHECK ("amber" >= 0 AND "sap" >= 0 AND "moon" >= 0 AND "crystals" >= 0 AND "trophies" >= 0);

-- Um atacante só tem uma batalha aberta por vez.
CREATE UNIQUE INDEX "ReinosBattle_one_active" ON "ReinosBattle"("attackerId") WHERE "finishedAt" IS NULL;

-- Mesma regra das demais tabelas (Princípio IV): RLS ligada e sem policies.
ALTER TABLE "ReinosVillage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosClan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosClanMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosClanRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosDonation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosNotice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosFriendship" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosBattle" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosWar" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReinosSeasonScore" ENABLE ROW LEVEL SECURITY;
