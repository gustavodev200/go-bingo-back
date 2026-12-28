-- CreateEnum
CREATE TYPE "PelejaMode" AS ENUM ('RANKED', 'FRIEND', 'CPU');

-- CreateTable
CREATE TABLE "PelejaPlayer" (
    "userId" UUID NOT NULL,
    "tag" CHAR(7) NOT NULL,
    "coins" INTEGER NOT NULL DEFAULT 0,
    "trophies" INTEGER NOT NULL DEFAULT 0,
    "best" INTEGER NOT NULL DEFAULT 0,
    "wins" INTEGER NOT NULL DEFAULT 0,
    "losses" INTEGER NOT NULL DEFAULT 0,
    "draws" INTEGER NOT NULL DEFAULT 0,
    "streak" INTEGER NOT NULL DEFAULT 0,
    "seasonKey" VARCHAR(7) NOT NULL DEFAULT '',
    "seasonPoints" INTEGER NOT NULL DEFAULT 0,
    "state" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PelejaPlayer_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PelejaFriendship" (
    "fromId" UUID NOT NULL,
    "toId" UUID NOT NULL,
    "accepted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PelejaFriendship_pkey" PRIMARY KEY ("fromId","toId")
);

-- CreateTable
CREATE TABLE "PelejaMatch" (
    "id" UUID NOT NULL,
    "mode" "PelejaMode" NOT NULL,
    "aId" UUID NOT NULL,
    "bId" UUID,
    "rivalName" VARCHAR(40),
    "winner" INTEGER NOT NULL,
    "crownsA" INTEGER NOT NULL,
    "crownsB" INTEGER NOT NULL,
    "trophiesA" INTEGER NOT NULL DEFAULT 0,
    "trophiesB" INTEGER NOT NULL DEFAULT 0,
    "ticks" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PelejaMatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PelejaPlayer_tag_key" ON "PelejaPlayer"("tag");

-- CreateIndex
CREATE INDEX "PelejaPlayer_trophies_idx" ON "PelejaPlayer"("trophies" DESC);

-- CreateIndex
CREATE INDEX "PelejaPlayer_seasonKey_seasonPoints_idx" ON "PelejaPlayer"("seasonKey", "seasonPoints" DESC);

-- CreateIndex
CREATE INDEX "PelejaFriendship_toId_idx" ON "PelejaFriendship"("toId");

-- CreateIndex
CREATE INDEX "PelejaMatch_aId_createdAt_idx" ON "PelejaMatch"("aId", "createdAt");

-- CreateIndex
CREATE INDEX "PelejaMatch_bId_createdAt_idx" ON "PelejaMatch"("bId", "createdAt");

-- AddForeignKey
ALTER TABLE "PelejaPlayer" ADD CONSTRAINT "PelejaPlayer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PelejaFriendship" ADD CONSTRAINT "PelejaFriendship_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "PelejaPlayer"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PelejaFriendship" ADD CONSTRAINT "PelejaFriendship_toId_fkey" FOREIGN KEY ("toId") REFERENCES "PelejaPlayer"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PelejaMatch" ADD CONSTRAINT "PelejaMatch_aId_fkey" FOREIGN KEY ("aId") REFERENCES "PelejaPlayer"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PelejaMatch" ADD CONSTRAINT "PelejaMatch_bId_fkey" FOREIGN KEY ("bId") REFERENCES "PelejaPlayer"("userId") ON DELETE SET NULL ON UPDATE CASCADE;


-- Saldo e troféus nunca negativos, mesmo com bug na aplicação.
ALTER TABLE "PelejaPlayer" ADD CONSTRAINT "PelejaPlayer_nonnegative"
  CHECK ("coins" >= 0 AND "trophies" >= 0 AND "seasonPoints" >= 0);

-- Mesma regra das demais tabelas (Princípio IV): RLS ligada e sem policies.
ALTER TABLE "PelejaPlayer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PelejaFriendship" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PelejaMatch" ENABLE ROW LEVEL SECURITY;
