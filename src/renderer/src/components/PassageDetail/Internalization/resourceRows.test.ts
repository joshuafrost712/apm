import { mediaRows, resourceRows, vernacularRow } from './resourceRows';
import { ArtifactType, MediaFileD, SectionResourceD } from '../../../model';
import { IRow } from '../../../context/PassageDetailContext';

// The crud and utils barrels pull in the localization chain, which jest cannot
// parse. Stub them, but keep the real `related` so these tests are honest.
jest.mock('../../../crud', () => ({
  related: jest.requireActual('../../../crud/related').related,
  VernacularTag: null,
}));

jest.mock('../../../utils', () => ({
  isVisual: () => false,
}));

const artifactType = (id: string, typename: string): ArtifactType =>
  ({
    type: 'artifacttype',
    id,
    attributes: { typename },
  }) as unknown as ArtifactType;

const media = (
  id: string,
  versionNumber: number,
  artifactTypeId: string | null,
  sourceMediaId: string | null = null
): MediaFileD =>
  ({
    type: 'mediafile',
    id,
    attributes: { versionNumber, originalFile: `${id}.mp3` },
    relationships: {
      artifactType: {
        data: artifactTypeId
          ? { type: 'artifacttype', id: artifactTypeId }
          : null,
      },
      sourceMedia: {
        data: sourceMediaId ? { type: 'mediafile', id: sourceMediaId } : null,
      },
    },
  }) as unknown as MediaFileD;

const sectionResource = (id: string, mediafileId: string): SectionResourceD =>
  ({
    type: 'sectionresource',
    id,
    attributes: { sequenceNum: 1, description: 'a resource' },
    relationships: {
      mediafile: { data: { type: 'mediafile', id: mediafileId } },
    },
  }) as unknown as SectionResourceD;

const rowsFor = (mediafiles: MediaFileD[], artifactTypes: ArtifactType[]) =>
  mediaRows({
    mediafiles,
    artifactTypes,
    categories: [],
    userResources: [],
    user: 'u1',
    localizedCategory: (slug: string) => slug,
    localizedType: (slug: string) => slug,
  });

// ArtifactTypeSlug.PhraseBackTranslation
const BT_SLUG = 'backtranslation';

describe('mediaRows isVernacular', () => {
  const btType = artifactType('at-bt', BT_SLUG);

  it('marks media with no artifactType relationship as vernacular', () => {
    const rows = rowsFor([media('m1', 1, null)], [btType]);
    expect(rows).toHaveLength(1);
    expect(rows[0].isVernacular).toBe(true);
  });

  it('marks media with a resolvable back-translation type as not vernacular', () => {
    const rows = rowsFor([media('m1', 1, 'at-bt')], [btType]);
    expect(rows).toHaveLength(1);
    expect(rows[0].isVernacular).toBe(false);
  });

  // The defect: the artifactType relationship is written correctly, but
  // artifactTypes.find() cannot resolve it because the artifacttype record is
  // not in the local Orbit cache. That used to read as vernacular.
  it('does not call media vernacular when artifactTypes.find cannot resolve its type', () => {
    const rows = rowsFor([media('m1', 1, 'at-bt')], []);
    expect(rows).toHaveLength(1);
    expect(rows[0].isVernacular).toBe(false);
  });

  it('keeps the vernacular first when no artifact types are cached', () => {
    const rows = rowsFor([media('bt', 1, 'at-bt'), media('vern', 1, null)], []);
    expect(rows.map((r) => r.id)).toEqual(['vern', 'bt']);
    expect(rows[0].isVernacular).toBe(true);
    expect(rows[1].isVernacular).toBe(false);
  });

  it('still treats an explicit vernacular artifact type as vernacular', () => {
    const vernType = artifactType('at-vern', 'vernacular');
    const rows = rowsFor([media('m1', 1, 'at-vern')], [vernType]);
    expect(rows[0].isVernacular).toBe(true);
  });
});

describe('vernacularRow', () => {
  const btType = artifactType('at-bt', BT_SLUG);

  it('picks the vernacular row', () => {
    const rows = rowsFor(
      [media('vern', 1, null), media('bt', 1, 'at-bt')],
      [btType]
    );
    expect(vernacularRow(rows)?.id).toBe('vern');
  });

  // The write path the artifact-type fix cannot reach: useOfflnMediafileCreate
  // skips the relationship when the id is '', so the take has no artifactType
  // at all and is vernacular by every type test. It takes the next vernacular
  // version number, so it sorts ahead of the real vernacular. Its sourceMedia
  // is what still identifies it as a take of something else.
  it('skips an untyped take that is derived from another recording', () => {
    const rows = rowsFor(
      [media('bt', 2, null, 'vern'), media('vern', 1, null)],
      [btType]
    );
    // the mistagged take sorts first, which is the reported symptom
    expect(rows[0].id).toBe('bt');
    expect(rows[0].isVernacular).toBe(true);
    // but it is not what gets loaded as the passage's primary audio
    expect(vernacularRow(rows)?.id).toBe('vern');
  });

  it('returns undefined when every row is derived or typed', () => {
    const rows = rowsFor([media('bt', 1, null, 'vern')], [btType]);
    expect(vernacularRow(rows)).toBeUndefined();
  });

  it('ignores a row whose mediafile is missing', () => {
    const orphan = { id: '', isVernacular: true, mediafile: {} } as IRow;
    expect(vernacularRow([orphan])).toBeUndefined();
  });

  // Callers concatenate mediaRows(...) with resourceRows(...). A section
  // resource saved before its artifacttype record cached carries no
  // artifactType at all, so it reads as vernacular and has no sourceMedia. It
  // must not be loaded as the passage's audio just because no real vernacular
  // exists. Built through resourceRows so the fixture cannot assert the
  // premise into being true.
  it('never picks a section-resource row', () => {
    const resourceMedia = media('res-untyped', 1, null);
    const resRows = resourceRows({
      res: [sectionResource('sr1', 'res-untyped')],
      mediafiles: [resourceMedia],
      artifactTypes: [btType],
      categories: [],
      userResources: [],
      user: 'u1',
      localizedCategory: (slug: string) => slug,
      localizedType: (slug: string) => slug,
    });
    // the premise: resourceRows really does mark it vernacular
    expect(resRows[0].isVernacular).toBe(true);
    expect(resRows[0].resource).toBeTruthy();

    const rows = rowsFor([media('bt', 1, 'at-bt')], [btType]);
    expect(vernacularRow(rows.concat(resRows))).toBeUndefined();
    // and develop's row-0 test was exposed to it whenever there were no media
    // rows, so this is not a regression the old code was immune to
    expect(vernacularRow(resRows)).toBeUndefined();
  });
});
