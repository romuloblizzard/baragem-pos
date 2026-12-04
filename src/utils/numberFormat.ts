/**
 * Utilitário seguro para conversão de números no formato brasileiro (ponto e vírgula).
 * Garante que valores como '0,16', '2,6', '1.250,50' ou '2000' sejam lidos com precisão decimal,
 * sem que o JavaScript descarte as casas após a vírgula.
 */
export function parseBrNumber(val: any): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const str = String(val).trim();
  if (str === '') return 0;

  // Se contiver tanto ponto quanto vírgula (ex: 1.250,50 ou 1,250.50)
  if (str.includes('.') && str.includes(',')) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      // Padrão brasileiro: 1.250,50 -> remove os pontos de milhar e troca vírgula por ponto
      const clean = str.replace(/\./g, '').replace(',', '.');
      const num = parseFloat(clean);
      return isNaN(num) ? 0 : num;
    } else {
      // Padrão americano: 1,250.50 -> remove as vírgulas de milhar
      const clean = str.replace(/,/g, '');
      const num = parseFloat(clean);
      return isNaN(num) ? 0 : num;
    }
  }

  // Se contiver apenas vírgula (ex: 0,16 ou 2,6 ou 50,5)
  if (str.includes(',')) {
    const clean = str.replace(',', '.');
    const num = parseFloat(clean);
    return isNaN(num) ? 0 : num;
  }

  // Se contiver apenas ponto ou nenhum separador:
  // Reconhece milhar brasileiro explícito (ex: '1.000', '2.000', '1.000.000'),
  // preservando frações decimais reais de estoque/garrafa (ex: '0.133', '1.069', '1.25').
  if (/^-?[1-9]\d{0,2}(\.\d{3}){2,}$/.test(str) || /^-?[1-9]\d{0,2}\.000$/.test(str)) {
    const clean = str.replace(/\./g, '');
    const num = parseFloat(clean);
    return isNaN(num) ? 0 : num;
  }

  const num = parseFloat(str);
  return isNaN(num) ? 0 : num;
}
