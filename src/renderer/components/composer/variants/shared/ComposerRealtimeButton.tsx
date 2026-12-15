import { AudioLines } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button, Tooltip } from '@cherrystudio/ui'
import { useMultiplePreferences } from '@renderer/data/hooks/usePreference'
import { useModels } from '@renderer/hooks/useModel'
import { useProviders } from '@renderer/hooks/useProvider'
import { realtimeVoiceStore } from '@renderer/services/voice'
import { getProviderDisplayName } from '@renderer/utils/naming'
import { resolveCloudVoiceVendor, supportsCloudRealtime } from '@shared/ai/voice'
import { MODEL_CAPABILITY } from '@shared/data/types/model'

import { COMPOSER_SEND_ACCESSORY_BUTTON_CLASS } from './ComposerControlScaffolding'

export function ComposerRealtimeButton({ topicId }: { topicId: string }) {
  const { t, i18n } = useTranslation()
  const [{ modelId, voiceId, outputDeviceId, microphoneDeviceId, language, vadEagerness, noiseReduction }] =
    useMultiplePreferences({
      modelId: 'feature.voice.realtime.model_id',
      voiceId: 'feature.voice.realtime.voice_id',
      outputDeviceId: 'feature.voice.realtime.output_device_id',
      microphoneDeviceId: 'feature.voice.input.device_id',
      language: 'feature.voice.realtime.language',
      vadEagerness: 'feature.voice.realtime.vad_eagerness',
      noiseReduction: 'feature.voice.realtime.noise_reduction'
    } as const)
  const { models } = useModels(
    { enabled: true, capability: MODEL_CAPABILITY.REALTIME },
    { fetchEnabled: Boolean(modelId) }
  )
  const { providers } = useProviders({ enabled: true }, { enabled: models.length > 0 })

  const model = models.find((candidate) => candidate.id === modelId && candidate.isEnabled)
  const provider = providers.find((candidate) => candidate.id === model?.providerId && candidate.isEnabled)
  if (!model || !provider || !supportsCloudRealtime(model, resolveCloudVoiceVendor(provider))) return null

  const label = t('voice.realtime.start')

  const startCall = () => {
    void realtimeVoiceStore.openCall({
      topicId,
      modelName: model.name,
      providerName: getProviderDisplayName(provider),
      options: {
        topicId,
        modelId: model.id,
        voice: voiceId || undefined,
        ...(language !== 'auto' && {
          language: language || new Intl.Locale(i18n.resolvedLanguage ?? i18n.language).language
        }),
        vadEagerness,
        noiseReduction,
        outputDeviceId,
        microphoneDeviceId
      }
    })
  }

  return (
    <Tooltip content={label}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={COMPOSER_SEND_ACCESSORY_BUTTON_CLASS}
        aria-label={label}
        onClick={startCall}>
        <AudioLines />
      </Button>
    </Tooltip>
  )
}
