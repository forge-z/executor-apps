const messages = new Map([
  ["invalid_amount", "Informe um valor positivo válido, como 1.234,56. O lançamento precisa valer pelo menos um centavo."],
  ["invalid_rate", "Informe uma taxa de câmbio válida e maior que zero."],
  ["invalid_currency", "Informe um código de moeda de três letras, como BRL ou USD."],
  ["payer_not_member", "Selecione quem pagou entre os participantes deste grupo."],
  ["invalid_shares", "Marque pelo menos um participante para dividir a despesa."],
  ["invalid_foreign", "Confira o valor e a taxa de câmbio. O valor convertido deve ser de pelo menos um centavo e estar dentro do limite aceito."],
  ["invalid_input", "Confira os campos preenchidos e tente novamente."],
  ["group_not_found", "O grupo foi removido ou não está disponível. Volte à lista de grupos."],
  ["invalid_group_name", "Preencha o nome do grupo com até 120 caracteres."],
  ["invalid_member_name", "Preencha o nome do participante com até 80 caracteres."],
  ["UiUnauthorized", "Sua sessão expirou. Entre novamente para salvar."],
  ["UiForbidden", "Você não tem permissão para salvar neste aplicativo."],
  ["UiDeploymentChanged", "O aplicativo foi atualizado. Recarregue a página e tente novamente."],
  ["unavailable", "O aplicativo está indisponível. Tente novamente em instantes."],
  ["account_required", "Conecte a conta exigida pelo aplicativo e tente novamente."],
]);

export function saveErrorMessage(error: unknown): string {
  const fallback = "A gravação não foi confirmada. Atualize a página e confira os dados.";
  if (typeof error === "string") return messages.get(error) ?? fallback;
  if (error && typeof error === "object") {
    const { message, reason, _tag } = error as { message?: unknown; reason?: unknown; _tag?: unknown };
    for (const code of [message, reason, _tag]) {
      if (typeof code !== "string") continue;
      const text = messages.get(code);
      if (text) return text;
    }
  }
  return fallback;
}
