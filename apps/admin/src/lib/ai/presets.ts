export interface StudioPhotoPreset {
  id: string
  label: string
  shortDesc: string
  bestFor: string
  prompt: string
  defaultAspect: '3:4' | '4:5' | '1:1'
  accent: 'emerald' | 'amber' | 'cyan' | 'violet'
}

const FAITHFULNESS_RULE =
  'CRITICAL: Faithfully preserve the exact garment color shade, weave texture, embroidery, border motif, zari work, prints, neckline, and fabric drape from the reference sample photos. Do not invent different patterns or alter the garment colors.'

export const STUDIO_PHOTO_PRESETS: StudioPhotoPreset[] = [
  {
    id: 'editorial_model',
    label: 'Editorial Indian Model',
    shortDesc: 'Warm luxury studio portrait on an Indian fashion model with soft directional daylight.',
    bestFor: 'Primary PDP hero photo',
    prompt: `High-fashion luxury Indian apparel editorial photograph featuring an Indian model wearing the exact garment shown in the reference photos. Soft natural window daylight, warm off-white plaster studio backdrop, crisp shallow depth of field, refined magazine styling, natural posture showing the full drape and silhouette. ${FAITHFULNESS_RULE}`,
    defaultAspect: '3:4',
    accent: 'emerald',
  },
  {
    id: 'lookbook_full',
    label: 'Architectural Lookbook',
    shortDesc: 'Full-length silhouette in a calm limestone & teak architectural interior.',
    bestFor: 'Occasion & collection cards',
    prompt: `Full-length luxury boutique lookbook photograph of a model wearing the exact garment from the reference photos inside a serene architectural space with muted limestone walls and warm natural shadows. Balanced editorial composition showing complete length, fall, hem, and border details. ${FAITHFULNESS_RULE}`,
    defaultAspect: '3:4',
    accent: 'violet',
  },
  {
    id: 'ghost_mannequin',
    label: 'Ghost Mannequin Studio',
    shortDesc: 'Clean catalog shot showing the garment shape without a visible model.',
    bestFor: 'Consistent catalog grids',
    prompt: `Clean luxury e-commerce ghost mannequin studio photograph of the exact garment from the reference photos. Centered upright symmetrical presentation, soft even diffused lighting, subtle natural contact shadow on a very light alabaster #F7F5F2 background, razor-sharp stitching and fabric details. ${FAITHFULNESS_RULE}`,
    defaultAspect: '3:4',
    accent: 'cyan',
  },
  {
    id: 'flatlay_drape',
    label: 'Luxury Flat-Lay Drape',
    shortDesc: 'Artfully folded and draped fabric styling on neutral linen surface.',
    bestFor: 'Sarees, dupattas & fabric drops',
    prompt: `Overhead luxury editorial flat-lay photograph of the exact garment or textile from the reference photos artfully draped in soft natural pleats on a muted warm stone surface. Soft natural side light highlighting texture, border motif, and drape richness, zero distracting props. ${FAITHFULNESS_RULE}`,
    defaultAspect: '4:5',
    accent: 'amber',
  },
  {
    id: 'macro_detail',
    label: 'Macro Weave & Craft Detail',
    shortDesc: 'Tight close-up celebrating weave, zari, embroidery, and handwork.',
    bestFor: 'Gallery slide 3–4 (trust builder)',
    prompt: `Ultra-detailed macro studio close-up photograph of the fabric weave, border, embroidery, and surface texture of the exact garment from the reference photos. Raking soft studio light revealing authentic thread depth, luster, and craftsmanship with gentle edge falloff. ${FAITHFULNESS_RULE}`,
    defaultAspect: '1:1',
    accent: 'amber',
  },
  {
    id: 'clean_cutout',
    label: 'Pure E-Commerce Backdrop',
    shortDesc: 'Bright neutral commercial shot ready for marketplaces and quick cards.',
    bestFor: 'Marketplace & quick grid listings',
    prompt: `Crisp high-resolution commercial studio product photograph of the exact garment from the reference photos on a seamless soft off-white #FAFAFA backdrop. Balanced three-point studio lighting, true-to-life color calibration, sharp focus edge to edge, clean presentation. ${FAITHFULNESS_RULE}`,
    defaultAspect: '3:4',
    accent: 'cyan',
  },
]

export function getPresetById(presetId: string): StudioPhotoPreset {
  return (
    STUDIO_PHOTO_PRESETS.find((p) => p.id === presetId) || STUDIO_PHOTO_PRESETS[0]!
  )
}
