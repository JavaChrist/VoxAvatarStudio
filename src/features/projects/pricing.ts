/**
 * Tarifs et fonctions d'estimation du Studio.
 * Unique source : l'UI et MCP appellent ces fonctions, sans copie des montants.
 * Aucun secret, aucun appel fournisseur.
 */

/** Tarif relevé le 2026-11-23 sur fal.ai/models/fal-ai/kling-video/ai-avatar/v2/pro : facturé à la seconde de vidéo produite. */
export const AVATAR_PRICE_PER_SECOND_USD = 0.115;

/** Silence que Kling ajoute en fin de vidéo (mesuré au spike du 2026-11-22) : il est facturé aussi. */
export const AVATAR_BILLED_TAIL_SECONDS = 1.6;

/** Tarif API ElevenLabs d'eleven_v4 (USD pour 1 000 caractères), relevé sur elevenlabs.io/pricing/api. */
export const VOICE_PRICE_PER_1K_USD = 0.08;

/**
 * Nano Banana sur fal : 0,0398 $ par image (page du modèle, 2026-11-25).
 * L'UI conserve le libellé arrondi « environ 0,04 $ ».
 */
export const GENERATED_IMAGE_COST_USD = 0.0398;

/**
 * Rendu Remotion / export WebM : GitHub Actions, dépôt public, runner standard.
 * 0 USD sous ces conditions. Ce n'est pas une facture.
 */
export const RENDER_EXPORT_COST_USD = 0;

/** Assemblage timeline côté Studio (pas un appel fournisseur). 0 USD. */
export const MONTAGE_COMPOSE_COST_USD = 0;

export const avatarCostUsd = (videoSeconds: number) => videoSeconds * AVATAR_PRICE_PER_SECOND_USD;

/** Estimation avant génération : durée de la voix plus la fin silencieuse facturée. */
export const estimateAvatarSeconds = (voiceSeconds: number) => voiceSeconds + AVATAR_BILLED_TAIL_SECONDS;
export const estimateAvatarCostUsd = (voiceSeconds: number) => avatarCostUsd(estimateAvatarSeconds(voiceSeconds));

export const estimateVoiceCostUsd = (characters: number) => (characters / 1000) * VOICE_PRICE_PER_1K_USD;

export const estimateInsertCostUsd = (imageCount: number) => imageCount * GENERATED_IMAGE_COST_USD;

export const estimateExportCostUsd = () => RENDER_EXPORT_COST_USD;

export const estimateMontageCostUsd = () => MONTAGE_COMPOSE_COST_USD;
