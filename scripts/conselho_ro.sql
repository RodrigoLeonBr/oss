-- Acesso de leitura do Conselho de Saúde à produção SUS agregada (LGPD).
-- Só a visão vw_producao_conselho (procedimento × CNES × mês; contagem de 1 a 4 suprimida; sem CID, CBO,
-- caráter, motivo de saída, UTI nem paciente onco). NÃO dá acesso a tb_producao_fato nem às demais tabelas.
-- Rodar como root/admin; trocar <SENHA> por uma senha forte guardada fora do repositório.
-- Não há conta criada por este arquivo até alguém executá-lo.
CREATE USER IF NOT EXISTS 'conselho_ro'@'%' IDENTIFIED BY '<SENHA>';
GRANT SELECT ON oss.vw_producao_conselho TO 'conselho_ro'@'%';
FLUSH PRIVILEGES;
-- A visão é SQL SECURITY DEFINER: o usuário lê o resultado agregado sem precisar de acesso ao fato.
