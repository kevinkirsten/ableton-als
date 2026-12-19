import { describe, expect, it } from "vitest"
import {
  decodeTimeSignatureId,
  gridIsConsistent,
  parseAlsDocument,
  parseHeader,
  parseScenes,
  readSceneTempo,
  unescapeXml,
} from "../../src/core/document.js"

// An audio clip with the same anatomy as the real files: the clip's `<Name>`
// comes BEFORE the SampleRef (which has another `<Name>`, the file's), and the
// project's `<RelativePath>` coexists with the source machine's `<PathHint>`.
function audioClip(options: {
  readonly label: string
  readonly loopStart: number
  readonly loopEnd: number
  readonly wav: string
  readonly warpSeconds?: number
  readonly isWarped?: boolean
}): string {
  const warpSeconds = options.warpSeconds ?? 0.0128424654823765874
  return `
    <AudioClip Id="1" Time="0">
      <CurrentStart Value="0" />
      <CurrentEnd Value="${options.loopEnd - options.loopStart}" />
      <Loop>
        <LoopStart Value="${options.loopStart}" />
        <LoopEnd Value="${options.loopEnd}" />
        <StartRelative Value="0" />
        <LoopOn Value="false" />
      </Loop>
      <Name Value="${options.label}" />
      <TimeSignature>
        <TimeSignatures>
          <RemoteableTimeSignature Id="0">
            <Numerator Value="4" />
            <Denominator Value="4" />
          </RemoteableTimeSignature>
        </TimeSignatures>
      </TimeSignature>
      <FollowTime Value="4" />
      <FollowActionA Value="4" />
      <FollowChanceA Value="1" />
      <IsWarped Value="${options.isWarped ?? true}" />
      <SampleRef>
        <FileRef>
          <RelativePathType Value="3" />
          <RelativePath>
            <RelativePathElement Id="20" Dir="STEMS" />
            <RelativePathElement Id="21" Dir="SET LIST" />
          </RelativePath>
          <Name Value="${options.wav}" />
          <SearchHint>
            <PathHint>
              <RelativePathElement Id="0" Dir="Users" />
              <RelativePathElement Id="1" Dir="jane.doe" />
            </PathHint>
          </SearchHint>
        </FileRef>
        <DefaultDuration Value="480000" />
        <DefaultSampleRate Value="48000" />
      </SampleRef>
      <WarpMarkers>
        <WarpMarker Id="2" SecTime="0" BeatTime="0" />
        <WarpMarker Id="3" SecTime="${warpSeconds}" BeatTime="0.03125" />
      </WarpMarkers>
    </AudioClip>`
}

// Every outer ClipSlot carries an INNER ClipSlot without an Id — the trap that
// fells a naive parser.
function slot(inner: string | null, id: number): string {
  return `
    <ClipSlot Id="${id}">
      <LomId Value="0" />
      <ClipSlot>
        <Value>${inner ?? ""}</Value>
      </ClipSlot>
      <HasStop Value="true" />
      <NeedRefreeze Value="true" />
    </ClipSlot>`
}

function audioTrack(options: {
  readonly id: number
  readonly name: string
  readonly color: number
  readonly target: string
  readonly clips: ReadonlyArray<string | null>
}): string {
  const sessionSlots = options.clips
    .map((clip, index) => slot(clip, index))
    .join("")
  // The FREEZE list comes first on purpose: if the parser picks by order
  // instead of by wrapper, the test breaks.
  const freezeSlots = options.clips
    .map((_, index) => slot(null, index))
    .join("")
  return `
    <AudioTrack Id="${options.id}">
      <Name>
        <EffectiveName Value="${options.name}" />
        <UserName Value="${options.name}" />
      </Name>
      <ColorIndex Value="${options.color}" />
      <DeviceChain>
        <FreezeSequencer>
          <ClipSlotList>${freezeSlots}</ClipSlotList>
        </FreezeSequencer>
        <MainSequencer>
          <ClipSlotList>${sessionSlots}</ClipSlotList>
          <Sample>
            <ArrangerAutomation>
              <Events />
            </ArrangerAutomation>
          </Sample>
        </MainSequencer>
        <AudioOutputRouting>
          <Target Value="${options.target}" />
          <UpperDisplayString Value="Ext. Out" />
          <LowerDisplayString Value="1/2" />
        </AudioOutputRouting>
      </DeviceChain>
    </AudioTrack>`
}

const V10_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Ableton MajorVersion="5" MinorVersion="10.0_377" SchemaChangeCount="6" Creator="Ableton Live 10.1.43" Revision="abc">
  <LiveSet>
    <NextPointeeId Value="154220" />
    <Tracks>
      ${audioTrack({
        id: 30,
        name: "CUE",
        color: 153,
        target: "AudioOut/External/M10",
        clips: [
          null,
          audioClip({
            label: "CUE",
            loopStart: 0,
            loopEnd: 4,
            wav: "Song_CUE.wav",
          }),
          audioClip({
            label: "CUE",
            loopStart: 4,
            loopEnd: 36,
            wav: "Song_CUE.wav",
          }),
          null,
        ],
      })}
      ${audioTrack({
        id: 31,
        name: "PERC / FX",
        color: 170,
        target: "AudioOut/External/S2",
        clips: [null, null, null, null],
      })}
    </Tracks>
    <MasterTrack>
      <Tempo>
        <Manual Value="146" />
      </Tempo>
      <TimeSignature>
        <Manual Value="201" />
      </TimeSignature>
      <ClipSlotList />
    </MasterTrack>
    <Scenes>
      <Scene Id="1" Value="" />
      <Scene Id="2" Value="CLICK 4/4;146 BPM" />
      <Scene Id="3" Value="SONG &amp; FRIENDS  4/4;146 BPM [1]" />
      <Scene Id="4" Value="INTRO   [8]" />
    </Scenes>
  </LiveSet>
</Ableton>`

describe("unescapeXml", () => {
  it("resolves the entities that appear in real names", () => {
    expect(unescapeXml("STARTS &amp; ENDS")).toBe("STARTS & ENDS")
    expect(unescapeXml("V1 &quot;Silent Night&quot;")).toBe('V1 "Silent Night"')
    expect(unescapeXml("TRIG =&gt; 2X")).toBe("TRIG => 2X")
  })
})

describe("parseHeader", () => {
  it("reads the Live 10 version", () => {
    const header = parseHeader(V10_XML)
    expect(header?.creator).toBe("Ableton Live 10.1.43")
    expect(header?.minorVersion).toBe("10.0_377")
    expect(header?.schemaChangeCount).toBe("6")
  })

  it("accepts Live 9, which has no SchemaChangeCount", () => {
    const header = parseHeader(
      '<Ableton MajorVersion="4" MinorVersion="9.5_327" Creator="Ableton Live 9.7" Revision="x">'
    )
    expect(header?.creator).toBe("Ableton Live 9.7")
    expect(header?.schemaChangeCount).toBeNull()
  })
})

describe("parseScenes", () => {
  it("reads the name from the ATTRIBUTE in the v10 schema", () => {
    const { schema, scenes } = parseScenes(V10_XML)
    expect(schema).toBe("v10")
    expect(scenes).toHaveLength(4)
    expect(scenes[0]!.rawName).toBe("")
    expect(scenes[2]!.rawName).toBe("SONG & FRIENDS  4/4;146 BPM [1]")
  })

  it("reads the name from the CHILD in the v12 schema, with structured tempo and time signature", () => {
    const v12 = `<Scenes>
      <Scene Id="10">
        <Name Value="CLICK - 132BPM 4/4" />
        <Color Value="13" />
        <Tempo Value="132" />
        <IsTempoEnabled Value="true" />
        <TimeSignatureId Value="201" />
      </Scene>
      <Scene Id="11">
        <Name Value="V1" />
        <Color Value="8" />
        <IsTempoEnabled Value="false" />
        <TimeSignatureId Value="200" />
      </Scene>
    </Scenes>`
    const { schema, scenes } = parseScenes(v12)
    expect(schema).toBe("v12")
    expect(scenes[0]!.rawName).toBe("CLICK - 132BPM 4/4")
    expect(scenes[0]!.tempo).toBe(132)
    expect(scenes[1]!.timeSignatureId).toBe(200)
  })
})

describe("single-quoted attributes", () => {
  // Ableton writes an attribute in single quotes when the value holds a
  // double quote. Seen in sets saved by Live 12.4.3 (60 such attributes in
  // one song file) and in the Live 10 golden pair.
  it("reads a v12 scene name that holds double quotes", () => {
    const v12 = `<Scenes>
      <Scene Id="10">
        <Name Value='INTERLUDE "B"' />
        <Color Value="13" />
        <Tempo Value="120" />
        <IsTempoEnabled Value="true" />
        <TimeSignatureId Value="201" />
      </Scene>
      <Scene Id="11">
        <Name Value="PLAIN" />
        <Color Value="8" />
      </Scene>
    </Scenes>`
    const { scenes } = parseScenes(v12)
    expect(scenes.map((scene) => scene.rawName)).toEqual([
      'INTERLUDE "B"',
      "PLAIN",
    ])
    expect(scenes[0]!.tempo).toBe(120)
  })

  it("reads a v10 scene name that holds double quotes", () => {
    const v10 = `<SceneNames>
      <Scene Id="1" Value='"death could not" 4/4;120 BPM' />
      <Scene Id="2" Value="PLAIN" />
    </SceneNames>`
    const { schema, scenes } = parseScenes(v10)
    expect(schema).toBe("v10")
    expect(scenes[0]!.rawName).toBe('"death could not" 4/4;120 BPM')
  })

  it("reads a single-quoted track name through the whole-document reader", () => {
    const xml = V10_XML.replace(
      /<EffectiveName Value="[^"]*"/,
      `<EffectiveName Value='THE "MAIN" BUS'`
    )
    expect(parseAlsDocument(xml).tracks[0]!.name).toBe('THE "MAIN" BUS')
  })

  it("stays linear on a long run of name characters (no ReDoS)", () => {
    // A crafted upload: one megabyte of word characters, then a single
    // single-quoted attribute so the normalizer cannot skip the document.
    // The old pattern rescanned the run from every position (quadratic).
    const xml = `<X>${"a".repeat(1_000_000)}</X>
      <SceneNames><Scene Id="1" Value='"Q" [2]' /></SceneNames>`
    const started = performance.now()
    const { scenes } = parseScenes(xml)
    expect(performance.now() - started).toBeLessThan(500)
    expect(scenes[0]!.rawName).toBe('"Q" [2]')
  })
})

describe("sample reference in the Live 12 shape", () => {
  // Structure copied from a set saved by Live 12.4.3, values replaced: there
  // is no `<Name>` and no element list, only `<RelativePath Value>` and
  // `<Path Value>`. Checked against eight real Live 12.4.3 song files, where
  // every one of 2,411 audio clips now reports its file name.
  const clip = `
    <AudioClip Id="1" Time="0">
      <Loop>
        <LoopStart Value="0" />
        <LoopEnd Value="16" />
        <LoopOn Value="false" />
      </Loop>
      <Name Value="KEYS STEM" />
      <IsWarped Value="true" />
      <SampleRef>
        <FileRef>
          <RelativePathType Value="1" />
          <RelativePath Value="../../Stems/Keys &amp; Pads/keys_stem.wav" />
          <Path Value="/Volumes/Demo SSD/Library/Stems/Keys &amp; Pads/keys_stem.wav" />
          <Type Value="2" />
          <LivePackName Value="" />
          <LivePackId Value="" />
          <OriginalFileSize Value="57297100" />
          <OriginalCrc Value="38780" />
          <SourceHint Value="" />
        </FileRef>
        <LastModDate Value="1673992979" />
        <SourceContext />
        <SampleUsageHint Value="0" />
        <DefaultDuration Value="9498947" />
        <DefaultSampleRate Value="48000" />
        <SamplesToAutoWarp Value="0" />
      </SampleRef>
      <WarpMarkers>
        <WarpMarker Id="2" SecTime="0" BeatTime="0" />
        <WarpMarker Id="3" SecTime="0.015625" BeatTime="0.03125" />
      </WarpMarkers>
    </AudioClip>`

  const document = (body: string): string =>
    `<Ableton MajorVersion="5" MinorVersion="12.0_12402" Creator="Ableton Live 12.4.3">
      <LiveSet><Tracks>${audioTrack({
        id: 20,
        name: "KEYS",
        color: 3,
        target: "AudioOut/Main",
        clips: [body],
      })}</Tracks>
      <MainTrack><Tempo><Manual Value="120" /></Tempo></MainTrack>
      <Scenes><Scene Id="1"><Name Value="A" /></Scene></Scenes></LiveSet></Ableton>`

  it("takes the file name from <Path>, and leaves the Live 10 dir chain empty", () => {
    const sample = parseAlsDocument(document(clip)).tracks[0]!.sessionClips[0]!
      .sample!
    expect(sample.fileName).toBe("keys_stem.wav")
    expect(sample.relativeDirs).toEqual([])
    expect(sample.frames).toBe(9498947)
    expect(sample.sampleRate).toBe(48000)
  })

  it("falls back to <RelativePath> when <Path> is empty", () => {
    const relativeOnly = clip.replace(/<Path Value="[^"]*" \/>/, '<Path Value="" />')
    const sample = parseAlsDocument(document(relativeOnly)).tracks[0]!
      .sessionClips[0]!.sample!
    expect(sample.fileName).toBe("keys_stem.wav")
  })

  it("still reports no name for a reference that states no file", () => {
    const empty = clip
      .replace(/<Path Value="[^"]*" \/>/, '<Path Value="" />')
      .replace(/<RelativePath Value="[^"]*" \/>/, '<RelativePath Value="" />')
    const sample = parseAlsDocument(document(empty)).tracks[0]!.sessionClips[0]!
      .sample!
    expect(sample.fileName).toBeNull()
  })
})

describe("parseAlsDocument", () => {
  const document = parseAlsDocument(V10_XML)

  it("reads tracks with name, color and routing", () => {
    expect(document.tracks).toHaveLength(2)
    expect(document.tracks[0]!.name).toBe("CUE")
    expect(document.tracks[0]!.colorIndex).toBe(153)
    expect(document.tracks[0]!.audioOutTarget).toBe("AudioOut/External/M10")
  })

  it("picks the SESSION list, not the freeze one (which comes first in the file)", () => {
    const cue = document.tracks[0]!
    expect(cue.sessionClips).toHaveLength(4)
    expect(cue.sessionClips.filter(Boolean)).toHaveLength(2)
  })

  it("maps slot → scene by POSITION", () => {
    const cue = document.tracks[0]!
    expect(cue.sessionClips[0]).toBeNull()
    expect(cue.sessionClips[1]?.loopStart).toBe(0)
    expect(cue.sessionClips[1]?.loopEnd).toBe(4)
    expect(cue.sessionClips[2]?.loopEnd).toBe(36)
    expect(cue.sessionClips[3]).toBeNull()
  })

  it("extracts the clip's geometry and warp", () => {
    const clip = document.tracks[0]!.sessionClips[1]!
    expect(clip.kind).toBe("audio")
    expect(clip.rawName).toBe("CUE")
    expect(clip.loopOn).toBe(false)
    expect(clip.isWarped).toBe(true)
    expect(clip.timeSignature).toEqual({ num: 4, den: 4 })
    expect(clip.followActionA).toBe(4)
    expect(clip.warpBpm).toBeCloseTo(146, 1)
    expect(clip.warpMarkerCount).toBe(2)
  })

  it("separates the WAV name from the clip label and ignores the source machine's PathHint", () => {
    const clip = document.tracks[0]!.sessionClips[1]!
    expect(clip.sample?.fileName).toBe("Song_CUE.wav")
    expect(clip.sample?.relativeDirs).toEqual(["STEMS", "SET LIST"])
    expect(clip.sample?.frames).toBe(480000)
    expect(clip.sample?.sampleRate).toBe(48000)
  })

  it("reads the master tempo, time signature and the Id allocator", () => {
    expect(document.masterTempo).toBe(146)
    expect(document.masterTimeSignatureId).toBe(201)
    expect(document.nextPointeeId).toBe(154220)
  })

  it("validates the grid invariant (one slot per scene in every list)", () => {
    expect(gridIsConsistent(document)).toBe(true)
  })

  it("flags an inconsistent grid when a slot is missing", () => {
    const broken = parseAlsDocument(
      V10_XML.replace('<Scene Id="4" Value="INTRO   [8]" />', "")
    )
    expect(gridIsConsistent(broken)).toBe(false)
  })
})

describe("decodeTimeSignatureId", () => {
  it("decodes the ids measured in the archive", () => {
    expect(decodeTimeSignatureId(201)).toEqual({ num: 4, den: 4 })
    expect(decodeTimeSignatureId(200)).toEqual({ num: 3, den: 4 })
    expect(decodeTimeSignatureId(203)).toEqual({ num: 6, den: 4 })
    expect(decodeTimeSignatureId(302)).toEqual({ num: 6, den: 8 })
    expect(decodeTimeSignatureId(198)).toEqual({ num: 1, den: 4 })
  })
})

describe("readSceneTempo", () => {
  it("reads the tokens the downgrade porter writes — both archive conventions", () => {
    expect(readSceneTempo("PREROLL CLICK  4/4;126 BPM")).toEqual({
      bpm: 126,
      timeSignatureLabel: "4/4",
    })
    expect(readSceneTempo("CLICK - 136BPM 4/4")).toEqual({
      bpm: 136,
      timeSignatureLabel: "4/4",
    })
  })

  it("accepts a comma as the decimal separator", () => {
    expect(readSceneTempo("X 135,5 BPM").bpm).toBe(135.5)
  })

  it("a name with no tokens reads as nothing programmed", () => {
    expect(readSceneTempo("SETLIST ABOVE")).toEqual({
      bpm: null,
      timeSignatureLabel: null,
    })
  })
})

describe("clip deactivation, warp markers and volume envelope", () => {
  function clipXml(
    options: {
      readonly disabled?: boolean
      readonly envelopes?: string
      readonly markers?: string
    } = {}
  ): string {
    const envelopes =
      options.envelopes === undefined
        ? ""
        : `<Envelopes><Envelopes>${options.envelopes}</Envelopes></Envelopes>`
    const disabled =
      options.disabled === undefined
        ? ""
        : `<Disabled Value="${options.disabled}" />`
    const markers =
      options.markers ??
      `<WarpMarker Id="0" SecTime="0" BeatTime="0" />
       <WarpMarker Id="1" SecTime="0.015625" BeatTime="0.03125" />`
    return `<AudioClip Id="1" Time="0">
      <Loop>
        <LoopStart Value="0" />
        <LoopEnd Value="16" />
        <LoopOn Value="false" />
      </Loop>
      <Name Value="CLIP" />
      ${envelopes}
      ${disabled}
      <IsWarped Value="true" />
      <WarpMarkers>${markers}</WarpMarkers>
    </AudioClip>`
  }

  function clipEnvelope(pointeeId: number): string {
    return `<ClipEnvelope Id="0">
      <EnvelopeTarget>
        <PointeeId Value="${pointeeId}" />
      </EnvelopeTarget>
      <Automation>
        <Events>
          <FloatEvent Id="206" Time="-63072000" Value="-1" />
          <FloatEvent Id="205" Time="110" Value="-1" />
          <FloatEvent Id="1" Time="110" Value="1" />
          <FloatEvent Id="22" Time="118" Value="1" />
          <FloatEvent Id="95" Time="118" Value="-1" />
        </Events>
      </Automation>
    </ClipEnvelope>`
  }

  function documentFor(
    clip: string,
    targets: { readonly main?: string; readonly freeze?: string } = {}
  ): string {
    return `<Ableton MajorVersion="5" MinorVersion="10.0_377" Creator="Ableton Live 10.1.43">
      <LiveSet>
        <Tracks>
          <AudioTrack Id="30">
            <Name><EffectiveName Value="TRACK" /></Name>
            <DeviceChain>
              <FreezeSequencer>
                <ClipSlotList>${slot(null, 0)}</ClipSlotList>
                ${targets.freeze ?? ""}
              </FreezeSequencer>
              <MainSequencer>
                <ClipSlotList>${slot(clip, 0)}</ClipSlotList>
                <Sample><ArrangerAutomation><Events /></ArrangerAutomation></Sample>
                ${targets.main ?? ""}
              </MainSequencer>
            </DeviceChain>
          </AudioTrack>
        </Tracks>
        <Scenes><Scene Id="1" Value="" /></Scenes>
      </LiveSet>
    </Ableton>`
  }

  function firstClip(xml: string) {
    return parseAlsDocument(xml).tracks[0]!.sessionClips[0]!
  }

  it("reads clip deactivation, defaulting to false when absent", () => {
    expect(
      firstClip(documentFor(clipXml({ disabled: true, envelopes: clipEnvelope(1) })))
        .disabled
    ).toBe(true)
    expect(firstClip(documentFor(clipXml({ disabled: false }))).disabled).toBe(
      false
    )
    expect(firstClip(documentFor(clipXml())).disabled).toBe(false)
  })

  it("returns every warp marker in file order", () => {
    const markers = `
      <WarpMarker Id="0" SecTime="0" BeatTime="0" />
      <WarpMarker Id="1" SecTime="0.015625" BeatTime="0.03125" />
      <WarpMarker Id="2" SecTime="1.5" BeatTime="4" />`
    const clip = firstClip(documentFor(clipXml({ markers })))
    expect(clip.warpMarkers).toEqual([
      { seconds: 0, beats: 0 },
      { seconds: 0.015625, beats: 0.03125 },
      { seconds: 1.5, beats: 4 },
    ])
  })

  it("reports no warp markers for a MIDI clip", () => {
    const midi = `<MidiClip Id="1" Time="0">
      <Name Value="MIDI" />
      <Disabled Value="true" />
    </MidiClip>`
    const clip = firstClip(documentFor(midi))
    expect(clip.kind).toBe("midi")
    expect(clip.disabled).toBe(true)
    expect(clip.warpMarkers).toEqual([])
    expect(clip.volumeEnvelope).toBeNull()
  })

  it("reads the volume envelope that targets the MainSequencer VolumeModulationTarget", () => {
    const clip = firstClip(
      documentFor(clipXml({ envelopes: clipEnvelope(54833), disabled: false }), {
        main: `<VolumeModulationTarget Id="54833"><LockEnvelope Value="0" /></VolumeModulationTarget>`,
      })
    )
    expect(clip.volumeEnvelope).toEqual([
      { time: -63072000, value: -1 },
      { time: 110, value: -1 },
      { time: 110, value: 1 },
      { time: 118, value: 1 },
      { time: 118, value: -1 },
    ])
  })

  it("ignores envelopes targeting another target, including the FreezeSequencer volume target", () => {
    const main = `<VolumeModulationTarget Id="54833"><LockEnvelope Value="0" /></VolumeModulationTarget>`
    const freeze = `<VolumeModulationTarget Id="999"><LockEnvelope Value="0" /></VolumeModulationTarget>`

    const otherTarget = firstClip(
      documentFor(clipXml({ envelopes: clipEnvelope(54834) }), {
        main:
          main +
          `<TranspositionModulationTarget Id="54834"><LockEnvelope Value="0" /></TranspositionModulationTarget>`,
      })
    )
    expect(otherTarget.volumeEnvelope).toBeNull()

    const freezeTarget = firstClip(
      documentFor(clipXml({ envelopes: clipEnvelope(999) }), { main, freeze })
    )
    expect(freezeTarget.volumeEnvelope).toBeNull()
  })
})
