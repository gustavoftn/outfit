-- Estampa da peça (regras de combinação) e destino quando separada para doar ou vender.
-- Já aplicado no Neon (montador-outfits, branch main) em 2026-12-18.
alter table public.pieces add column if not exists pattern text not null default 'Lisa' check (length(pattern) <= 20);
alter table public.pieces add column if not exists fate text check (fate in ('doar', 'vender'));
notify pgrst, 'reload schema';
