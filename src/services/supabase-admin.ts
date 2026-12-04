import { supabase } from './supabase';

/**
 * ⚠️ SEGURANÇA: Chaves service_role NUNCA devem ser usadas com prefixo VITE_ no frontend,
 * pois o Vite embute variáveis VITE_* em texto plano no JavaScript público entregue ao navegador.
 * Este módulo foi neutralizado e aponta para o cliente autenticado padrão (`supabase`).
 */
export const supabaseAdmin = supabase;
