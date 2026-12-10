import type {MessageCatalog} from '../core';

const messages:MessageCatalog={
  '旧工程未记录预处理方式，请选择本次重跑模式。':['This older project did not record its preprocessing mode. Choose one for this rerun.','Este proyecto anterior no registró el preprocesamiento. Elige un modo para repetirlo.'],
  '选择处理方式':['Choose a mode','Elegir un modo'],
  '完整混音':['Full mix','Mezcla completa'],
  '人声聚焦':['Vocal focus','Enfoque vocal'],
  '音频、计算与结果均留在当前浏览器，不上传服务器。工程保存在此浏览器，清除网站数据会移除；下载工程包可备份。关闭页面会中止计算。':[
    'Audio, processing and results stay in this browser and are not uploaded. Projects are saved in this browser; clearing site data removes them. Download a project package for backup. Closing the page stops processing.',
    'El audio, el procesamiento y los resultados permanecen en este navegador y no se suben al servidor. Los proyectos se guardan en este navegador; borrar los datos del sitio los elimina. Descarga un paquete del proyecto como copia de seguridad. Cerrar la página detiene el procesamiento.'
  ],
  '正在检查本机转录能力…':['Checking local transcription support…','Comprobando la compatibilidad con la transcripción local…'],
  '本机转录就绪；首次使用时按需下载组件，速度取决于设备。':['Local transcription is ready. Components download on first use; speed depends on your device.','La transcripción local está lista. Los componentes se descargan al usarlos por primera vez; la velocidad depende del dispositivo.'],
  '本机转录不可用：{reason}':['Local transcription is unavailable: {reason}','La transcripción local no está disponible: {reason}'],
  '准备本地音频':['Preparing local audio','Preparando el audio local'],
  '下载本地转录组件':['Downloading local transcription components','Descargando los componentes de transcripción local'],
  '校验本地模型':['Checking the local model','Verificando el modelo local'],
  '正在本机转录':['Transcribing on this device','Transcribiendo en este dispositivo'],
  '校验音符结果':['Validating the note results','Validando los resultados de notas'],
  '在本机转录所选片段':['Transcribe the selected segment locally','Transcribir el fragmento seleccionado en este dispositivo'],
  '本机转录进度':['Local transcription progress','Progreso de la transcripción local'],
  '正在取消本机计算…':['Cancelling local processing…','Cancelando el procesamiento local…'],
  '请先打开有效的本机工程。':['Open a valid local project first.','Abre primero un proyecto local válido.'],
  '请先打开有效的本机工程，再编辑声部。':['Open a valid local project before editing voices.','Abre un proyecto local válido antes de editar las voces.'],
  '请先打开有效的本机工程，再生成编配候选。':['Open a valid local project before generating arrangement candidates.','Abre un proyecto local válido antes de generar propuestas de arreglo.'],
  '请先打开有效的本机工程，再简化左手。':['Open a valid local project before simplifying the left hand.','Abre un proyecto local válido antes de simplificar la mano izquierda.'],
  '请先打开有效的本机工程，再导出谱面。':['Open a valid local project before exporting notation.','Abre un proyecto local válido antes de exportar la partitura.'],
  '按当前固定音符在本机生成参考音色 WAV，最多180秒；无需确认速度或生成谱面。文件下载到你的设备，后续编辑不会改变已下载文件。':[
    'Generate a reference-tone WAV locally from the fixed notes, up to 180 seconds. No confirmed tempo or notation is required. The file downloads to your device; later edits do not alter it.',
    'Genera un WAV con sonido de referencia en este dispositivo a partir de las notas fijadas, de hasta 180 segundos. No requiere confirmar el tempo ni generar una partitura. El archivo se descarga a tu dispositivo; las ediciones posteriores no lo modifican.'
  ],
  '正在本机生成参考 WAV…':['Generating the reference WAV locally…','Generando el WAV de referencia en este dispositivo…'],
  'MusicXML 在本机生成；PDF 由浏览器打印保存，排版仍需核对。':['MusicXML is generated locally. Save a PDF through browser printing; check the layout before saving.','MusicXML se genera en este dispositivo. Guarda el PDF mediante la impresión del navegador; revisa la maquetación antes de guardarlo.'],
  '在本机重跑所选局部片段':['Re-transcribe the selected range locally','Volver a transcribir el fragmento seleccionado en este dispositivo'],
  '请先打开有效的本机工程，再重跑局部片段。':['Open a valid local project before re-transcribing a range.','Abre un proyecto local válido antes de volver a transcribir un fragmento.'],
  '本次局部片段在本机计算，可在上方取消或重试。完成后仍需手动选择候选，不会自动采纳。':[
    'This range is processed locally. Cancel or retry above. Once it finishes, select a candidate manually; results are never adopted automatically.',
    'Este fragmento se procesa en tu dispositivo. Puedes cancelar o reintentar arriba. Al terminar, elige una propuesta manualmente; los resultados nunca se aplican automáticamente.'
  ],
  '音频范围或采样数据无效，请重新选择片段。':['The audio range or samples are invalid. Select the segment again.','El intervalo de audio o las muestras no son válidos. Selecciona de nuevo el fragmento.'],
  '当前浏览器不支持本机转录，请使用较新的浏览器。':['This browser does not support local transcription. Use a recent browser.','Este navegador no admite la transcripción local. Usa un navegador reciente.'],
  '本机已有转录任务，请等待完成或先取消。':['A local transcription is already running. Wait or cancel it first.','Ya hay una transcripción local en curso. Espera a que termine o cancélala primero.'],
  '本机转录超时，请缩短片段后重试。':['Local transcription timed out. Try a shorter segment.','La transcripción local agotó el tiempo de espera. Prueba con un fragmento más corto.'],
  '本地转录组件下载或校验失败，请重试。':['Local transcription components could not be downloaded or verified. Try again.','No se pudieron descargar o verificar los componentes de transcripción local. Inténtalo de nuevo.'],
  '本机转录未完成，请重试或缩短片段。':['Local transcription did not finish. Retry or select a shorter segment.','La transcripción local no terminó. Reinténtalo o selecciona un fragmento más corto.'],
};
export default messages;
