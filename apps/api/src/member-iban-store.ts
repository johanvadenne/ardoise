export interface MemberIbanRecord {
  readonly groupId: string;
  readonly memberId: string;
  /** Enveloppe chiffrée, jamais un IBAN lisible. Voir `crypto/secret-box.ts`. */
  readonly sealedIban: string;
  readonly createdAt: string;
}

/**
 * Les IBAN des membres qui ont choisi le stockage synchronisé (V1.1, lot A).
 *
 * Le magasin ne voit jamais d'IBAN en clair : il reçoit et rend une enveloppe
 * scellée. Le chiffrement et le déchiffrement vivent dans la route, au plus
 * près du moment où la valeur sert.
 */
export interface MemberIbanStore {
  find(groupId: string, memberId: string): Promise<MemberIbanRecord | null>;
  listForGroup(groupId: string): Promise<MemberIbanRecord[]>;
  upsert(record: MemberIbanRecord): Promise<void>;
  remove(groupId: string, memberId: string): Promise<void>;
  removeAllForGroup(groupId: string): Promise<void>;
}
