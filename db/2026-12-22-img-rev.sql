-- Hash da foto de cada peça: o app compara com a cópia do aparelho e só baixa a foto que mudou.
-- Opcional: sem a coluna, o app funciona e baixa as fotos a cada abertura.
alter table public.pieces add column if not exists img_rev text generated always as (md5(img)) stored;
notify pgrst, 'reload schema';
