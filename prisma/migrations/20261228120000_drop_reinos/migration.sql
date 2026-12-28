-- Reinos da Mata saiu da plataforma: remove as tabelas e os tipos do jogo.
-- Sem CASCADE: se algo de fora depender deles, a migração falha em vez de apagar mais.
DROP TABLE
  "ReinosSeasonScore",
  "ReinosBattle",
  "ReinosWar",
  "ReinosFriendship",
  "ReinosNotice",
  "ReinosMessage",
  "ReinosDonation",
  "ReinosClanRequest",
  "ReinosClanMember",
  "ReinosClan",
  "ReinosVillage";

DROP TYPE "ReinosBattleKind";
DROP TYPE "ReinosRole";
DROP TYPE "ReinosClanAccess";
