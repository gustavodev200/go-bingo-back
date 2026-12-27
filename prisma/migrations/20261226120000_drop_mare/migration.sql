-- Maré Brava saiu da plataforma: remove a tabela dos mundos.
-- Sem CASCADE: se algo depender dela, a migração falha em vez de apagar mais.
DROP TABLE "MareWorld";
