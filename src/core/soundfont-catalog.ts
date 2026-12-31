export interface SoundFontInstrument {
  /** General MIDI SoundFont identifier matching `<id>-mp3.js` */
  id: string;
  /** GM 1-based program number (1..128) */
  gmProgram: number;
  /** Chinese display name */
  name: string;
  /** Category label */
  category: string;
  /** Included in the quick recommended pack */
  recommended?: boolean;
}

export const RECOMMENDED_PACK_IDS: string[] = [
  'harmonica',
  'accordion',
  'acoustic_grand_piano',
  'flute',
  'violin',
  'alto_sax',
];

/**
 * Curated & extended General MIDI instrument list for on-demand offline download.
 * Zero audio files are bundled inside the APK installer.
 */
export const SOUNDFONT_CATALOG: SoundFontInstrument[] = [
  { id: 'harmonica', gmProgram: 22, name: '口琴 Harmonica', category: '推荐 / 簧片', recommended: true },
  { id: 'accordion', gmProgram: 21, name: '手风琴 Accordion', category: '推荐 / 簧片', recommended: true },
  { id: 'tango_accordion', gmProgram: 23, name: '探戈手风琴', category: '簧片' },
  { id: 'acoustic_grand_piano', gmProgram: 1, name: '大钢琴 Piano', category: '推荐 / 键盘', recommended: true },
  { id: 'flute', gmProgram: 74, name: '长笛 Flute', category: '推荐 / 管乐', recommended: true },
  { id: 'violin', gmProgram: 41, name: '小提琴 Violin', category: '推荐 / 弦乐', recommended: true },
  { id: 'alto_sax', gmProgram: 66, name: '中音萨克斯 Sax', category: '推荐 / 管乐', recommended: true },

  { id: 'bright_acoustic_piano', gmProgram: 2, name: '明亮钢琴', category: '键盘' },
  { id: 'electric_piano_1', gmProgram: 5, name: '电钢琴', category: '键盘' },
  { id: 'harpsichord', gmProgram: 7, name: '羽管键琴', category: '键盘' },
  { id: 'celesta', gmProgram: 9, name: '钢片琴', category: '键盘' },
  { id: 'music_box', gmProgram: 11, name: '八音盒', category: '打击' },
  { id: 'vibraphone', gmProgram: 12, name: '颤音琴', category: '打击' },
  { id: 'marimba', gmProgram: 13, name: '马林巴', category: '打击' },
  { id: 'church_organ', gmProgram: 20, name: '管风琴', category: '簧片' },

  { id: 'acoustic_guitar_nylon', gmProgram: 25, name: '尼龙吉他', category: '吉他' },
  { id: 'acoustic_guitar_steel', gmProgram: 26, name: '钢弦吉他', category: '吉他' },
  { id: 'viola', gmProgram: 42, name: '中提琴', category: '弦乐' },
  { id: 'cello', gmProgram: 43, name: '大提琴', category: '弦乐' },
  { id: 'orchestral_harp', gmProgram: 47, name: '竖琴', category: '弦乐' },
  { id: 'string_ensemble_1', gmProgram: 49, name: '弦乐合奏', category: '弦乐' },

  { id: 'trumpet', gmProgram: 57, name: '小号', category: '铜管' },
  { id: 'trombone', gmProgram: 58, name: '长号', category: '铜管' },
  { id: 'french_horn', gmProgram: 61, name: '圆号', category: '铜管' },
  { id: 'soprano_sax', gmProgram: 65, name: '高音萨克斯', category: '管乐' },
  { id: 'tenor_sax', gmProgram: 67, name: '次中音萨克斯', category: '管乐' },
  { id: 'oboe', gmProgram: 69, name: '双簧管', category: '管乐' },
  { id: 'clarinet', gmProgram: 72, name: '单簧管', category: '管乐' },
  { id: 'piccolo', gmProgram: 73, name: '短笛', category: '管乐' },
  { id: 'recorder', gmProgram: 75, name: '竖笛', category: '管乐' },
  { id: 'pan_flute', gmProgram: 76, name: '排箫', category: '管乐' },
  { id: 'ocarina', gmProgram: 80, name: '陶笛', category: '管乐' },

  { id: 'erhu', gmProgram: 111, name: '二胡 (Fiddle)', category: '民族' },
  { id: 'koto', gmProgram: 108, name: '古筝/日本筝', category: '民族' },
  { id: 'bagpipe', gmProgram: 110, name: '风笛', category: '民族' },
];
