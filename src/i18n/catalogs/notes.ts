const notes: Record<string, readonly [string, string]> = {
  "修改已提交。": [
    "Changes submitted.",
    "Cambios enviados."
  ],
  "已载入当前音符。": [
    "Current note loaded.",
    "Nota actual cargada."
  ],
  "当前音符已变化；输入已保留，请重载当前音符后再修改。": [
    "The note has changed. Your input is preserved; reload it before editing.",
    "La nota ha cambiado. Se conserva lo escrito; vuelve a cargarla antes de editar."
  ],
  "正在提交修改…": [
    "Submitting changes…",
    "Enviando cambios…"
  ],
  "修改已提交，等待工程读回。": [
    "Changes submitted; waiting for the project to reload.",
    "Cambios enviados; esperando la lectura del proyecto."
  ],
  "提交失败，输入已保留：{reason}": [
    "Submission failed; your input is preserved: {reason}",
    "No se pudo enviar; se conserva lo escrito: {reason}"
  ],
  "音高（MIDI 0—127）": [
    "Pitch (MIDI 0–127)",
    "Altura (MIDI 0–127)"
  ],
  "开始 / 秒": [
    "Start / seconds",
    "Inicio / segundos"
  ],
  "结束 / 秒": [
    "End / seconds",
    "Fin / segundos"
  ],
  "力度（0—1）": [
    "Velocity (0–1)",
    "Velocidad MIDI (0–1)"
  ],
  "当前音符已变化，请重载后再删除。": [
    "The note has changed; reload it before deleting.",
    "La nota ha cambiado; vuelve a cargarla antes de eliminarla."
  ],
  "正在删除所选音符…": [
    "Deleting the selected note…",
    "Eliminando la nota seleccionada…"
  ],
  "删除失败，输入已保留：{reason}": [
    "Deletion failed; your input is preserved: {reason}",
    "No se pudo eliminar; se conserva lo escrito: {reason}"
  ],
  "所选音符属性": [
    "Selected note properties",
    "Propiedades de la nota seleccionada"
  ],
  "所选音符 · ": [
    "Selected note · ",
    "Nota seleccionada · "
  ],
  "原始输出只读，请先创建校订副本。": [
    "The raw result is read-only. Create a correction copy first.",
    "El resultado original es de solo lectura. Crea primero una copia de corrección."
  ],
  "当前音符已变化；草稿输入已保留，请重载后再提交。": [
    "The note has changed. Your draft is preserved; reload before submitting.",
    "La nota ha cambiado. Se conserva el borrador; vuelve a cargarla antes de enviar."
  ],
  "修改音符演奏参数": [
    "Edit note performance parameters",
    "Editar parámetros de interpretación de la nota"
  ],
  "声部": [
    "Voice",
    "Voz"
  ],
  "· 通道 ": [
    "· Channel ",
    "· Canal "
  ],
  "正在提交…": [
    "Submitting…",
    "Enviando…"
  ],
  "提交音符修改": [
    "Submit note changes",
    "Enviar cambios de la nota"
  ],
  "删除所选音符": [
    "Delete selected note",
    "Eliminar la nota seleccionada"
  ],
  "只改所选音符；可用撤销恢复，原始快照保留。": [
    "Only the selected note changes. Undo can restore it; the raw snapshot is preserved.",
    "Solo cambia la nota seleccionada. Puedes deshacer; se conserva la instantánea original."
  ],
  "重载当前音符": [
    "Reload current note",
    "Volver a cargar la nota"
  ],
  "细分音 ": [
    "Microtonal offset ",
    "Desviación microtonal "
  ],
  "音分 · 本次保持": [
    "cents · unchanged",
    "cents · sin cambios"
  ],
  "音符卷帘": [
    "Piano roll",
    "Piano roll"
  ],
  "音符与演奏时间": [
    "Notes and performance timing",
    "Notas y tiempos de interpretación"
  ],
  "个实际音符 · ": [
    " notes · ",
    " notas · "
  ],
  "个声部 · ": [
    " voices · ",
    " voces · "
  ],
  "原始输出": [
    "Raw result",
    "Resultado original"
  ],
  "校订版本": [
    "Correction version",
    "Versión de corrección"
  ],
  "改编版本": [
    "Arrangement version",
    "Versión de arreglo"
  ],
  "音频播放位置": [
    "Audio playback position",
    "Posición de reproducción del audio"
  ],
  "播放位置不可用": [
    "Playback position unavailable",
    "Posición de reproducción no disponible"
  ],
  "{value0} / {value1} 秒": [
    "{value0} / {value1} s",
    "{value0} / {value1} s"
  ],
  "横向缩放": [
    "Horizontal zoom",
    "Zoom horizontal"
  ],
  "卷帘横向缩放": [
    "Piano roll horizontal zoom",
    "Zoom horizontal del piano roll"
  ],
  "秒网格 · 不改演奏时值": [
    "Seconds grid · performance timing unchanged",
    "Cuadrícula en segundos · no cambia la interpretación"
  ],
  "速度未确认 · 使用秒网格": [
    "Tempo unconfirmed · seconds grid",
    "Tempo sin confirmar · cuadrícula en segundos"
  ],
  "点击空白或标尺定位；点击音符选择并定位。": [
    "Click blank space or the ruler to seek; click a note to select it and seek.",
    "Haz clic en un espacio vacío o en la regla para desplazarte; pulsa una nota para seleccionarla y situarte en ella."
  ],
  "实际音符；左右方向键切换，Enter定位，Home和End跳到首尾": [
    "Notes: use Left/Right to select, Enter to seek, Home/End for first/last",
    "Notas: Izquierda/Derecha para seleccionar, Intro para situarte, Inicio/Fin para ir a la primera o última"
  ],
  "按演奏秒绘制的音符卷帘": [
    "Piano roll in performance seconds",
    "Piano roll en segundos de interpretación"
  ],
  "{value0}，{value1}至{value2}秒，声部{value3}，力度{value4}": [
    "{value0}, {value1} to {value2} seconds, voice {value3}, velocity {value4}",
    "{value0}, de {value1} a {value2} segundos, voz {value3}, velocidad MIDI {value4}"
  ],
  "音频播放位置在当前音符区间之外。": [
    "Audio playback is outside this note document's range.",
    "La reproducción del audio está fuera del intervalo de este documento de notas."
  ],
  "当前版本没有音符。这里不生成示例音符；可等待真实转录结果或由工程加入音符。": [
    "This version has no notes. No sample notes are generated here; use a transcription result or add notes in the project.",
    "Esta versión no tiene notas. Aquí no se generan notas de ejemplo; usa una transcripción o añade notas al proyecto."
  ],
  "所选音符已不在当前版本中，请重新选择。": [
    "The selected note is no longer in this version. Select another note.",
    "La nota seleccionada ya no está en esta versión. Selecciona otra."
  ],
  "聚焦卷帘后：← → 选择音符 · Home / End 首尾 · Enter 定位 · Esc 取消。输入框内按键只编辑文字。": [
    "With the piano roll focused: ← → select notes · Home / End first/last · Enter seek · Esc clear selection. In text fields, keys only edit text.",
    "Con el piano roll enfocado: ← → seleccionar notas · Inicio / Fin primera/última · Intro situarte · Esc cancelar selección. En campos de texto, las teclas solo editan texto."
  ],
  "选择音符后可查看音高、起止、力度与声部。": [
    "Select a note to view its pitch, start, end, velocity and voice.",
    "Selecciona una nota para ver su altura, inicio, fin, velocidad MIDI y voz."
  ],
  "原始输出只读，需先创建校订副本。": [
    "The raw result is read-only; create a correction copy first.",
    "El resultado original es de solo lectura; crea primero una copia de corrección."
  ],
  "{cents}音分": [
    "{cents} cents",
    "{cents} cents"
  ],
  "时间必须是有限数值": [
    "Time must be a finite number.",
    "El tiempo debe ser un número finito."
  ],
  "总时长必须是有限数值": [
    "Duration must be a finite number.",
    "La duración debe ser un número finito."
  ],
  "缩放必须是有限数值": [
    "Zoom must be a finite number.",
    "El zoom debe ser un número finito."
  ],
  "音高必须是有限数值": [
    "Pitch must be a finite number.",
    "La altura debe ser un número finito."
  ],
  "音分必须是有限数值": [
    "Cents must be a finite number.",
    "Los cents deben ser un número finito."
  ],
  "指针位置必须是有限数值": [
    "Pointer position must be a finite number.",
    "La posición del puntero debe ser un número finito."
  ],
  "视口位置必须是有限数值": [
    "Viewport position must be a finite number.",
    "La posición de la vista debe ser un número finito."
  ],
  "视口宽度必须是有限数值": [
    "Viewport width must be a finite number.",
    "El ancho de la vista debe ser un número finito."
  ],
  "总时长须在0—600秒": [
    "Duration must be between 0 and 600 seconds.",
    "La duración debe estar entre 0 y 600 segundos."
  ],
  "缩放须在16—160像素/秒": [
    "Zoom must be between 16 and 160 pixels per second.",
    "El zoom debe estar entre 16 y 160 píxeles por segundo."
  ],
  "视口宽度须大于0": [
    "Viewport width must be greater than zero.",
    "El ancho de la vista debe ser mayor que cero."
  ],
  "音高须填写有限数值": [
    "Enter a finite number for pitch.",
    "Introduce un número finito para la altura."
  ],
  "开始时间须填写有限数值": [
    "Enter a finite number for start time.",
    "Introduce un número finito para el inicio."
  ],
  "结束时间须填写有限数值": [
    "Enter a finite number for end time.",
    "Introduce un número finito para el fin."
  ],
  "力度须填写有限数值": [
    "Enter a finite number for velocity.",
    "Introduce un número finito para la velocidad MIDI."
  ],
  "音高须为0—127的整数": [
    "Pitch must be an integer from 0 to 127.",
    "La altura debe ser un entero de 0 a 127."
  ],
  "开始时间须在0—{duration}秒": [
    "Start time must be between 0 and {duration} seconds.",
    "El inicio debe estar entre 0 y {duration} segundos."
  ],
  "结束时间不能超过{duration}秒": [
    "End time cannot exceed {duration} seconds.",
    "El fin no puede superar los {duration} segundos."
  ],
  "结束须比开始至少晚0.001秒": [
    "The end must be at least 0.001 seconds after the start.",
    "El fin debe ser al menos 0,001 segundos posterior al inicio."
  ],
  "力度须在0—1；0会保留为静音音符": [
    "Velocity must be from 0 to 1; zero keeps the note silent.",
    "La velocidad MIDI debe estar entre 0 y 1; el valor cero conserva la nota en silencio."
  ],
  "请选择当前工程中的声部": [
    "Select a voice from the current project.",
    "Selecciona una voz del proyecto actual."
  ],
  "没有尚未提交的修改": [
    "There are no unsubmitted changes.",
    "No hay cambios pendientes de enviar."
  ],
  "当前文档没有声部，请先确认声部": [
    "This document has no voices. Define the voices first.",
    "Este documento no tiene voces. Defínelas primero."
  ],
  "当前文档的声部标识重复，请先修正，不能合并或忽略重复声部": [
    "This document has duplicate voice IDs. Fix them first; duplicates cannot be merged or ignored.",
    "El documento tiene identificadores de voz duplicados. Corrígelos; no se pueden fusionar ni omitir."
  ],
  "部分音符或踏板指向不存在的声部，请先修正声部归属": [
    "Some notes or pedals reference missing voices. Fix their voice assignments first.",
    "Algunas notas o pedales remiten a voces inexistentes. Corrige primero sus asignaciones."
  ],
  "当前有{count}个声部；钢琴双谱表须由一至两个明确声部完整覆盖，请先显式调整声部，不会忽略多余声部": [
    "There are {count} voices. A piano grand staff requires one or two explicitly assigned voices covering all notes. Adjust the voices first; none will be ignored.",
    "Hay {count} voces. El sistema de piano requiere una o dos voces asignadas explícitamente que cubran todas las notas. Ajusta las voces primero; no se omitirá ninguna."
  ],
  "请明确选择右手声部": [
    "Select the right-hand voice explicitly.",
    "Selecciona explícitamente la voz de la mano derecha."
  ],
  "原右手声部已不存在，请重新选择右手": [
    "The previous right-hand voice no longer exists. Select it again.",
    "La voz anterior de la mano derecha ya no existe. Vuelve a seleccionarla."
  ],
  "请明确选择左手声部，或明确选择空左手": [
    "Select the left-hand voice or explicitly choose an empty left hand.",
    "Selecciona la voz de la mano izquierda o elige explícitamente una mano izquierda vacía."
  ],
  "空左手只适用于仅有一个右手声部的文档；当前其余声部不能省略": [
    "An empty left hand is only valid for a document containing one right-hand voice. Other voices cannot be omitted.",
    "La mano izquierda vacía solo es válida si el documento contiene una única voz para la derecha. No se pueden omitir las demás voces."
  ],
  "左右手不能使用同一个声部": [
    "The two hands cannot use the same voice.",
    "Las dos manos no pueden usar la misma voz."
  ],
  "原左手声部已不存在，请重新选择左手": [
    "The previous left-hand voice no longer exists. Select it again.",
    "La voz anterior de la mano izquierda ya no existe. Vuelve a seleccionarla."
  ],
  "仍有声部未映射：{names}": [
    "Unassigned voices remain: {names}",
    "Quedan voces sin asignar: {names}"
  ],
  "请先创建或校订音符文档": [
    "Create or edit a note document first.",
    "Crea o edita primero un documento de notas."
  ],
  "请先明确确认速度": [
    "Confirm the tempo first.",
    "Confirma primero el tempo."
  ],
  "请先明确确认拍号": [
    "Confirm the time signature first.",
    "Confirma primero el compás."
  ],
  "请先生成独立量化谱面": [
    "Generate the separate quantized score first.",
    "Genera primero la partitura cuantizada independiente."
  ],
  "请填写1—1000字的本次谱面标题": [
    "Enter a score title of 1–1,000 characters.",
    "Introduce un título de partitura de 1 a 1000 caracteres."
  ],
  "请为当前每个声部明确选择有效谱号": [
    "Select a valid clef for every current voice.",
    "Selecciona una clave válida para cada voz actual."
  ],
  "请填写参考 WAV 的开始与结束秒数": [
    "Enter start and end times for the reference WAV in seconds.",
    "Introduce el inicio y el fin del WAV de referencia en segundos."
  ],
  "范围须在文档内、大于0且最多180秒": [
    "The range must be within the document and longer than zero, up to 180 seconds.",
    "El intervalo debe estar dentro del documento, durar más de cero y no superar los 180 segundos."
  ],
  "范围须至少包含一个48kHz采样帧且最多180秒": [
    "The range must include at least one 48 kHz sample frame and be no longer than 180 seconds.",
    "El intervalo debe incluir al menos una muestra a 48 kHz y no superar los 180 segundos."
  ],
  "等待生成参考 WAV": [
    "Waiting to render the reference WAV",
    "Esperando la generación del WAV de referencia"
  ],
  "正在生成参考 WAV，文件尚未导出": [
    "Rendering the reference WAV; the file has not been exported yet",
    "Generando el WAV de referencia; el archivo aún no se ha exportado"
  ],
  "正在请求取消": [
    "Requesting cancellation",
    "Solicitando cancelación"
  ],
  "固定音符参考 WAV 文件已导出": [
    "Fixed note reference WAV exported",
    "WAV de referencia de notas fijadas exportado"
  ],
  "参考 WAV 文件导出失败": [
    "Reference WAV export failed",
    "No se pudo exportar el WAV de referencia"
  ],
  "参考 WAV 任务已取消": [
    "Reference WAV task cancelled",
    "Tarea de WAV de referencia cancelada"
  ],
  "参考 WAV 任务已中断": [
    "Reference WAV task interrupted",
    "Tarea de WAV de referencia interrumpida"
  ],
  "等待转录": [
    "Waiting for transcription",
    "Esperando la transcripción"
  ],
  "正在转录": [
    "Transcribing",
    "Transcribiendo"
  ],
  "任务已完成": [
    "Task completed",
    "Tarea completada"
  ],
  "转录失败": [
    "Transcription failed",
    "La transcripción ha fallado"
  ],
  "已取消": [
    "Cancelled",
    "Cancelado"
  ],
  "已中断": [
    "Interrupted",
    "Interrumpido"
  ],
  "操作未提交，请查看工程状态": [
    "The operation was not submitted. Check the project status.",
    "La operación no se ha enviado. Comprueba el estado del proyecto."
  ],
  "工程、文档或素材库已变化，请在当前文档重新选择音符。": [
    "The project, document or library has changed. Select notes again in the current document.",
    "El proyecto, documento o biblioteca ha cambiado. Vuelve a seleccionar las notas en el documento actual."
  ],
  "请在桌面版打开工程后编辑声部。": [
    "Open the project in the desktop app to edit voices.",
    "Abre el proyecto en la aplicación de escritorio para editar las voces."
  ],
  "工程或素材库已切换，请在当前工程重新选择声部。": [
    "The project or library has changed. Select voices again in the current project.",
    "El proyecto o la biblioteca ha cambiado. Vuelve a seleccionar las voces en el proyecto actual."
  ],
  "请在桌面版打开工程后生成编配候选。": [
    "Open the project in the desktop app to generate an arrangement candidate.",
    "Abre el proyecto en la aplicación de escritorio para generar una propuesta de arreglo."
  ],
  "工程或素材库已变化，请重新预览后提交。": [
    "The project or library has changed. Preview again before submitting.",
    "El proyecto o la biblioteca ha cambiado. Genera otra vista previa antes de enviar."
  ],
  "请在桌面版打开工程后简化左手。": [
    "Open the project in the desktop app to simplify the left hand.",
    "Abre el proyecto en la aplicación de escritorio para simplificar la mano izquierda."
  ],
  "工程、文档或素材库已变化，请重新预览后提交。": [
    "The project, document or library has changed. Preview again before submitting.",
    "El proyecto, documento o biblioteca ha cambiado. Genera otra vista previa antes de enviar."
  ],
  "速度须为20—300 BPM，未确认可留空": [
    "Tempo must be 20–300 BPM. Leave it blank if unconfirmed.",
    "El tempo debe ser de 20 a 300 BPM. Déjalo en blanco si no está confirmado."
  ],
  "区间时长须为1—600秒": [
    "The interval must last 1–600 seconds.",
    "El intervalo debe durar de 1 a 600 segundos."
  ],
  "请填写片段开始与结束秒数": [
    "Enter the excerpt's start and end times in seconds.",
    "Introduce el inicio y el fin del fragmento en segundos."
  ],
  "请先创建校订分支，原始结果只读": [
    "Create a correction branch first. The raw result is read-only.",
    "Crea primero una rama de corrección. El resultado original es de solo lectura."
  ],
  "请明确填写并确认20—300 BPM": [
    "Enter and confirm a tempo of 20–300 BPM.",
    "Introduce y confirma un tempo de 20 a 300 BPM."
  ],
  "当前播放时间无法对应到可编辑音符区间，请先定位到区间内。": [
    "The playback time is outside the editable note range. Seek within the range first.",
    "La posición de reproducción está fuera del intervalo de notas editable. Sitúate primero dentro de él."
  ],
  "请在桌面版打开工程后导出谱面": [
    "Open the project in the desktop app to export the score.",
    "Abre el proyecto en la aplicación de escritorio para exportar la partitura."
  ],
  "素材库、工程或版本已变化，请在当前文档重新确认导出设置": [
    "The library, project or version has changed. Confirm export settings again in the current document.",
    "La biblioteca, el proyecto o la versión ha cambiado. Confirma otra vez la exportación en el documento actual."
  ],
  "音符文档已切换，请重新确认导出设置": [
    "The note document has changed. Confirm the export settings again.",
    "El documento de notas ha cambiado. Confirma de nuevo los ajustes de exportación."
  ],
  "导出草稿不属于当前素材库或文档，请重新填写": [
    "The export draft belongs to a different library or document. Enter the settings again.",
    "El borrador de exportación pertenece a otra biblioteca o documento. Vuelve a introducir los ajustes."
  ],
  "当前谱面任务尚未结束，请稍后再导出": [
    "The current score task is still running. Wait before exporting again.",
    "La tarea de partitura actual sigue en curso. Espera antes de exportar otra vez."
  ],
  "请明确选择左手声部或空左手": [
    "Select a left-hand voice or an empty left hand explicitly.",
    "Selecciona explícitamente una voz de mano izquierda o una mano izquierda vacía."
  ],
  "请先从有来源记录的音频转录创建校订分支。": [
    "First create a correction branch from an audio transcription with source records.",
    "Crea primero una rama de corrección a partir de una transcripción de audio con registro de origen."
  ],
  "局部采纳目前需要来自音频转录的校订文档；只读原始结果、手动、MIDI 与旧版转录暂不支持。": [
    "Applying local changes currently requires a correction document from audio transcription. Raw results, manual documents, MIDI and legacy transcriptions are not supported.",
    "La aplicación de cambios locales requiere un documento de corrección de una transcripción de audio. Aún no admite resultados originales, documentos manuales, MIDI ni transcripciones antiguas."
  ],
  "缺少这份校订文档对应的原始转录记录，不能固定局部采纳来源。": [
    "The original transcription record for this correction document is missing, so the local change source cannot be fixed.",
    "Falta el registro de transcripción original de este documento de corrección; no se puede fijar el origen de los cambios locales."
  ],
  "固定原音频缺失或哈希不一致。": [
    "The fixed source audio is missing or its hash does not match.",
    "Falta el audio original fijado o su hash no coincide."
  ],
  "工程或分支已变化，请重新保存固定基准。": [
    "The project or branch has changed. Save a new fixed baseline.",
    "El proyecto o la rama ha cambiado. Guarda una nueva base fijada."
  ],
  "固定基准内容或来源已变化，请重新保存固定基准。": [
    "The baseline content or source has changed. Save a new fixed baseline.",
    "El contenido o el origen de la base ha cambiado. Guarda una nueva base fijada."
  ],
  "当前草稿与固定基准已不同；请重新保存基准，再选择范围与比较。": [
    "The draft differs from the fixed baseline. Save a new baseline, then choose a range and compare.",
    "El borrador difiere de la base fijada. Guarda una nueva base y después elige un intervalo y compara."
  ],
  "固定基准没有音频转录来源。": [
    "The fixed baseline has no audio transcription source.",
    "La base fijada no tiene origen de transcripción de audio."
  ],
  "请明确填写文档内的局部开始和结束秒数。": [
    "Enter the local start and end times within the document in seconds.",
    "Introduce el inicio y el fin del intervalo local dentro del documento, en segundos."
  ],
  "局部范围须在固定文档内，大于0且最多180秒。": [
    "The local range must be within the fixed document, longer than zero and no longer than 180 seconds.",
    "El intervalo local debe estar dentro del documento fijado, durar más de cero y no superar los 180 segundos."
  ],
  "固定原音频不再可用。": [
    "The fixed source audio is no longer available.",
    "El audio original fijado ya no está disponible."
  ],
  "按采样帧确定的范围超出固定文档，请稍微缩小选区。": [
    "The sample-aligned range exceeds the fixed document. Narrow the selection slightly.",
    "El intervalo ajustado a muestras supera el documento fijado. Reduce un poco la selección."
  ],
  "请重新保存固定基准。": [
    "Save a new fixed baseline.",
    "Guarda una nueva base fijada."
  ],
  "比较后工程版本已变化，请重新比较并逐项选择。": [
    "The project version has changed since comparison. Compare again and choose each action.",
    "La versión del proyecto ha cambiado desde la comparación. Compara de nuevo y elige cada acción."
  ],
  "所选原始快照已变化，请重新比较。": [
    "The selected raw snapshot has changed. Compare again.",
    "La instantánea original seleccionada ha cambiado. Compara de nuevo."
  ],
  "局部范围已变化，请重新比较。": [
    "The local range has changed. Compare again.",
    "El intervalo local ha cambiado. Compara de nuevo."
  ],
  "工程或分支已变化，请重新操作。": [
    "The project or branch has changed. Try the operation again.",
    "El proyecto o la rama ha cambiado. Repite la operación."
  ],
  "请先保存固定基准并比较候选。": [
    "Save a fixed baseline and compare a candidate first.",
    "Guarda primero una base fijada y compara una propuesta."
  ],
  "候选原始快照已变化，请重新比较。": [
    "The candidate raw snapshot has changed. Compare again.",
    "La instantánea original de la propuesta ha cambiado. Compara de nuevo."
  ],
  "范围或候选已变化，请重新比较。": [
    "The range or candidate has changed. Compare again.",
    "El intervalo o la propuesta ha cambiado. Compara de nuevo."
  ],
  "固定基准未保存，请查看工程状态。": [
    "The fixed baseline was not saved. Check the project status.",
    "No se ha guardado la base fijada. Comprueba el estado del proyecto."
  ],
  "保存期间工程、分支或完整草稿已变化；快照保留，请重新固定。": [
    "The project, branch or full draft changed while saving. The snapshot is preserved; fix a new baseline.",
    "El proyecto, rama o borrador completo cambió durante el guardado. Se conserva la instantánea; fija una nueva base."
  ],
  "固定快照没有音符文档。": [
    "The fixed snapshot has no note document.",
    "La instantánea fijada no tiene documento de notas."
  ],
  "基准已固定。请填写文档内的局部范围，再明确提交同源转录。": [
    "Baseline fixed. Enter a local range within the document, then submit a transcription from the same source.",
    "Base fijada. Introduce un intervalo local dentro del documento y envía una transcripción del mismo audio original."
  ],
  "请先保存固定基准。": [
    "Save a fixed baseline first.",
    "Guarda primero una base fijada."
  ],
  "固定基准没有原音来源。": [
    "The fixed baseline has no source audio.",
    "La base fijada no tiene audio original."
  ],
  "局部转录未提交。": [
    "The local transcription was not submitted.",
    "La transcripción local no se ha enviado."
  ],
  "收到的任务与本次固定原音或实际范围不一致，未选择任何候选。": [
    "The returned task does not match the fixed audio or actual range. No candidate was selected.",
    "La tarea recibida no coincide con el audio fijado o el intervalo real. No se ha seleccionado ninguna propuesta."
  ],
  "局部任务已提交。原始结果保存后，请自行选择候选并点击比较；不会自动采纳。": [
    "Local task submitted. After its raw result is saved, select a candidate and compare. Nothing is applied automatically.",
    "Tarea local enviada. Cuando se guarde el resultado original, elige una propuesta y compárala. No se aplica nada automáticamente."
  ],
  "已刷新当前转录任务。请选择已保存的原始快照，再比较。": [
    "Transcription task refreshed. Select a saved raw snapshot, then compare.",
    "Tarea de transcripción actualizada. Elige una instantánea original guardada y compara."
  ],
  "请明确选择一个已保存的候选原始快照。": [
    "Select a saved candidate raw snapshot explicitly.",
    "Selecciona explícitamente una instantánea original guardada de la propuesta."
  ],
  "比较期间工程已变化，请重新比较。": [
    "The project changed during comparison. Compare again.",
    "El proyecto ha cambiado durante la comparación. Compara de nuevo."
  ],
  "新旧音符完整保留；邻近搜索过密而未完成，已撤回全部建议。可缩小范围或手动逐项比较，当前没有选择任何动作。": [
    "All old and new notes are preserved. The nearby search was too dense to complete, so all suggestions were withdrawn. Narrow the range or compare manually; no actions are selected.",
    "Se conservan todas las notas antiguas y nuevas. La búsqueda cercana era demasiado densa y no terminó; se retiraron todas las sugerencias. Reduce el intervalo o compara manualmente; no hay acciones seleccionadas."
  ],
  "新旧音符与邻近建议已列出；所有动作仍为空，请逐项选择。建议不是正确答案。": [
    "Old and new notes and nearby suggestions are listed. No actions are selected; choose them individually. Suggestions are not verified answers.",
    "Se muestran las notas antiguas y nuevas y las sugerencias cercanas. No hay acciones seleccionadas; elígelas una a una. Las sugerencias no son respuestas verificadas."
  ],
  "请输入候选表中的整数序号，范围为 1—{count}；原替换选择已清除。": [
    "Enter an integer candidate number from 1 to {count}. The previous replacement choice was cleared.",
    "Introduce un número entero de propuesta entre 1 y {count}. Se ha borrado la sustitución anterior."
  ],
  "当前没有候选音符；原替换选择已清除。": [
    "There are no candidate notes. The previous replacement choice was cleared.",
    "No hay notas propuestas. Se ha borrado la sustitución anterior."
  ],
  "该候选跨越选区边界，不能替换；原替换选择已清除。": [
    "This candidate crosses the selection boundary and cannot replace a note. The previous choice was cleared.",
    "La propuesta cruza el límite de selección y no puede sustituir una nota. Se ha borrado la elección anterior."
  ],
  "该候选已用于其他替换或新增，不能再次使用；原替换选择已清除。": [
    "This candidate is already used for another replacement or addition. It cannot be reused; the previous choice was cleared.",
    "La propuesta ya se usa en otra sustitución o adición. No puede reutilizarse; se ha borrado la elección anterior."
  ],
  "无法生成独立音符ID，请重新比较。": [
    "Could not create a unique note ID. Compare again.",
    "No se pudo crear un identificador único para la nota. Compara de nuevo."
  ],
  "每项替换都须明确选择候选音符与原有目标声部。": [
    "Every replacement needs an explicitly selected candidate note and existing target voice.",
    "Cada sustitución requiere elegir explícitamente una nota propuesta y una voz de destino existente."
  ],
  "跨越选区边界的候选不能替换原音符。": [
    "Candidates crossing the selection boundary cannot replace original notes.",
    "Las propuestas que cruzan el límite de selección no pueden sustituir notas originales."
  ],
  "同一候选只能用于一次替换或新增。": [
    "A candidate can be used only once, for a replacement or an addition.",
    "Cada propuesta solo puede usarse una vez, en una sustitución o adición."
  ],
  "跨越选区边界的候选不能新增。": [
    "Candidates crossing the selection boundary cannot be added.",
    "No se pueden añadir propuestas que crucen el límite de selección."
  ],
  "每项新增都须明确选择原有目标声部。": [
    "Every addition needs an explicitly selected existing target voice.",
    "Cada adición requiere elegir explícitamente una voz de destino existente."
  ],
  "新增音符必须使用独立的新ID。": [
    "Added notes must have new, unique IDs.",
    "Las notas añadidas deben tener identificadores nuevos y únicos."
  ],
  "尚未选择任何动作；不会自动采纳建议。": [
    "No actions are selected. Suggestions will not be applied automatically.",
    "No hay acciones seleccionadas. Las sugerencias no se aplicarán automáticamente."
  ],
  "一次最多明确选择1000项动作，请缩小本次范围。": [
    "Select at most 1,000 actions at a time. Narrow the range.",
    "Selecciona como máximo 1000 acciones a la vez. Reduce el intervalo."
  ],
  "请为独立候选填写名称。": [
    "Enter a name for the independent candidate.",
    "Introduce un nombre para la propuesta independiente."
  ],
  "候选未确认保存，请查看工程状态后重新比较。": [
    "Candidate saving was not confirmed. Check the project status, then compare again.",
    "No se confirmó el guardado de la propuesta. Comprueba el estado del proyecto y compara de nuevo."
  ],
  "返回的候选身份无法核对，请查看固定版本记录。": [
    "The returned candidate identity could not be verified. Check the fixed-version record.",
    "No se pudo verificar la identidad de la propuesta recibida. Comprueba el registro de la versión fijada."
  ],
  "操作返回后工程已变化，请在版本列表核对原固定结果。": [
    "The project changed after the operation. Check the original fixed result in the version list.",
    "El proyecto cambió después de la operación. Comprueba el resultado fijado original en la lista de versiones."
  ],
  "已创建独立候选与固定结果。原分支和原始快照保留，新谱面需重新生成。": [
    "Independent candidate and fixed result created. The original branch and raw snapshot are preserved; regenerate the new score.",
    "Se han creado la propuesta independiente y el resultado fijado. Se conservan la rama y la instantánea originales; hay que regenerar la nueva partitura."
  ],
  "音符与乐谱": [
    "Notes and scores",
    "Notas y partituras"
  ],
  "可校订的音符版本": [
    "Editable note versions",
    "Versiones de notas editables"
  ],
  "音频转录与 MIDI 导入先保存只读原始快照，再由你明确创建校订分支；当前作品保留。手动音符会保留手动来源。": [
    "Audio transcription and MIDI import first save a read-only raw snapshot. You then choose to create a correction branch; the current work is preserved. Manually entered notes keep their manual origin.",
    "La transcripción de audio y la importación MIDI guardan primero una instantánea original de solo lectura. Después puedes crear una rama de corrección; se conserva el trabajo actual. Las notas manuales mantienen su origen manual."
  ],
  "原音频片段转录": [
    "Source audio excerpt transcription",
    "Transcripción de un fragmento de audio original"
  ],
  "从原音频转录音符": [
    "Transcribe notes from source audio",
    "Transcribir notas del audio original"
  ],
  "正在读取转录后端状态…": [
    "Checking the transcription service…",
    "Comprobando el servicio de transcripción…"
  ],
  "转录后端可用 · {value0} {value1}": [
    "Transcription service ready · {value0} {value1}",
    "Servicio de transcripción disponible · {value0} {value1}"
  ],
  "转录后端不可用：{value0}": [
    "Transcription service unavailable: {value0}",
    "Servicio de transcripción no disponible: {value0}"
  ],
  "尚未就绪": [
    "Not ready yet",
    "Aún no está listo"
  ],
  "刷新转录后端状态": [
    "Refresh transcription service status",
    "Actualizar el estado del servicio de transcripción"
  ],
  "选择原音频": [
    "Select source audio",
    "Seleccionar audio original"
  ],
  "请选择当前工程中的音频": [
    "Select audio from the current project",
    "Selecciona audio del proyecto actual"
  ],
  "片段开始 / 秒": [
    "Excerpt start / seconds",
    "Inicio del fragmento / segundos"
  ],
  "转录片段开始秒": [
    "Transcription excerpt start in seconds",
    "Inicio del fragmento de transcripción en segundos"
  ],
  "片段结束 / 秒": [
    "Excerpt end / seconds",
    "Fin del fragmento / segundos"
  ],
  "转录片段结束秒": [
    "Transcription excerpt end in seconds",
    "Fin del fragmento de transcripción en segundos"
  ],
  "每次最多180秒，可选择非零起点。结果从片段的0秒记时，并保留原音频范围。限定单乐器或单人声尝试，不保证混合热歌的多乐器与全声部转录。": [
    "Choose up to 180 seconds per task, starting anywhere in the audio. Results start at zero within the excerpt and retain the source range. Try a single instrument or solo voice; transcription of every instrument and voice in a mixed song is not guaranteed.",
    "Elige hasta 180 segundos por tarea, desde cualquier punto del audio. El resultado comienza en cero dentro del fragmento y conserva el intervalo original. Prueba con un instrumento o una voz solista; no se garantiza transcribir todos los instrumentos y voces de una canción mezclada."
  ],
  "实际采样范围：{value0}—{value1}秒；提交与保存使用这个范围。": [
    "Sample-aligned range: {value0}–{value1} seconds. This range is used for submission and saving.",
    "Intervalo ajustado a muestras: {value0}–{value1} segundos. Se usa este intervalo al enviar y guardar."
  ],
  "请先把原音频导入当前工程；MIDI 与图片不会列为音频来源。": [
    "Import source audio into this project first. MIDI files and images are not audio sources.",
    "Importa primero el audio original al proyecto. Los archivos MIDI y las imágenes no son fuentes de audio."
  ],
  "固定所选片段并转录": [
    "Fix the selected excerpt and transcribe",
    "Fijar el fragmento seleccionado y transcribir"
  ],
  "当前音频转录任务": [
    "Current audio transcription task",
    "Tarea actual de transcripción de audio"
  ],
  "原始快照已验证并保存；创建校订分支后可编辑": [
    "Raw snapshot verified and saved. Create a correction branch to edit it.",
    "Instantánea original verificada y guardada. Crea una rama de corrección para editarla."
  ],
  "任务结果未采用，请查看原因": [
    "Task result was not accepted. Review the reason.",
    "No se ha aceptado el resultado de la tarea. Revisa el motivo."
  ],
  "任务已完成，正在核对原始结果": [
    "Task completed; checking the raw result",
    "Tarea completada; comprobando el resultado original"
  ],
  "固定片段：{value0}—{value1}秒": [
    "Fixed excerpt: {value0}–{value1} seconds",
    "Fragmento fijado: {value0}–{value1} segundos"
  ],
  "任务与固定来源": [
    "Task and fixed source",
    "Tarea y origen fijado"
  ],
  "任务 {value0}": [
    "Task {value0}",
    "Tarea {value0}"
  ],
  "固定版本 {value0}": [
    "Fixed version {value0}",
    "Versión fijada {value0}"
  ],
  "刷新转录任务": [
    "Refresh transcription task",
    "Actualizar la tarea de transcripción"
  ],
  "取消转录任务": [
    "Cancel transcription task",
    "Cancelar la tarea de transcripción"
  ],
  "重试原固定转录任务": [
    "Retry the original fixed transcription task",
    "Reintentar la tarea de transcripción fijada original"
  ],
  "已保存音频转录任务": [
    "Saved audio transcription tasks",
    "Tareas de transcripción de audio guardadas"
  ],
  "已保存的转录任务": [
    "Saved transcription tasks",
    "Tareas de transcripción guardadas"
  ],
  "重启后可在这里查看失败、中断或完成的原任务。查看不会重新转录或创建快照；只有明确点击原任务重试才会继续处理。": [
    "After a restart, review failed, interrupted or completed tasks here. Viewing does not transcribe again or create a snapshot. Processing resumes only when you explicitly retry a task.",
    "Después de reiniciar, consulta aquí las tareas fallidas, interrumpidas o completadas. Consultarlas no repite la transcripción ni crea instantáneas. Solo se reanuda el procesamiento al reintentar una tarea explícitamente."
  ],
  "刷新转录历史": [
    "Refresh transcription history",
    "Actualizar el historial de transcripción"
  ],
  "正在读取已保存任务…": [
    "Loading saved tasks…",
    "Cargando tareas guardadas…"
  ],
  "当前工程尚无已保存的转录任务。": [
    "This project has no saved transcription tasks.",
    "Este proyecto aún no tiene tareas de transcripción guardadas."
  ],
  "{value0} · {value1}—{value2}秒": [
    "{value0} · {value1}–{value2} seconds",
    "{value0} · {value1}–{value2} segundos"
  ],
  "原任务来源": [
    "Original task source",
    "Origen de la tarea original"
  ],
  "查看／恢复原固定任务": [
    "View / restore the original fixed task",
    "Ver / recuperar la tarea fijada original"
  ],
  "仅显示最近20项转录任务；更早任务仍保存在工程库中。": [
    "Showing the latest 20 transcription tasks. Older tasks remain in the project library.",
    "Se muestran las últimas 20 tareas de transcripción. Las anteriores siguen guardadas en la biblioteca del proyecto."
  ],
  "导入 MIDI 原始素材": [
    "Import a source MIDI file",
    "Importar un archivo MIDI original"
  ],
  "{value0}MIDI 不含录音，可使用下方参考音色试听演奏事件。": [
    "{value0} A MIDI file contains no recording. Use the reference tone below to audition its performance events.",
    "{value0} Un archivo MIDI no contiene una grabación. Usa el timbre de referencia de abajo para escuchar sus eventos de interpretación."
  ],
  "选择本机 MIDI 文件后先保存只读原始快照，再明确创建校订分支；当前分支与已有作品保留。": [
    "Select a local MIDI file to save a read-only raw snapshot, then explicitly create a correction branch. The current branch and existing work are preserved.",
    "Selecciona un MIDI local para guardar una instantánea original de solo lectura y después crea explícitamente una rama de corrección. Se conservan la rama actual y el trabajo existente."
  ],
  "MIDI 文件选择需要桌面版。": [
    "Selecting MIDI files requires the desktop app.",
    "La selección de archivos MIDI requiere la aplicación de escritorio."
  ],
  "只读原始音符快照": [
    "Read-only raw note snapshot",
    "Instantánea original de notas de solo lectura"
  ],
  "请选择已保存的原始结果": [
    "Select a saved raw result",
    "Selecciona un resultado original guardado"
  ],
  "音频转录": [
    "Audio transcription",
    "Transcripción de audio"
  ],
  "原始快照只读 · {value0}  条读取诊断 · 不保证无损还原 MIDI。": [
    "Read-only raw snapshot · {value0} import diagnostics · lossless MIDI reconstruction is not guaranteed.",
    "Instantánea original de solo lectura · {value0} diagnósticos de importación · no se garantiza reconstruir el MIDI sin pérdidas."
  ],
  "原始快照只读 · {value0} {value1}  · 原音频 {value2}—{value3}秒。校订时保留原始结果。": [
    "Read-only raw snapshot · {value0} {value1} · source audio {value2}–{value3} seconds. The raw result is preserved during correction.",
    "Instantánea original de solo lectura · {value0} {value1} · audio original {value2}–{value3} segundos. Se conserva el resultado original durante la corrección."
  ],
  "从所选原始快照创建校订分支": [
    "Create a correction branch from the selected raw snapshot",
    "Crear una rama de corrección desde la instantánea original seleccionada"
  ],
  "手动区间时长 / 秒": [
    "Manual document duration / seconds",
    "Duración del documento manual / segundos"
  ],
  "已确认速度 / BPM": [
    "Confirmed tempo / BPM",
    "Tempo confirmado / BPM"
  ],
  "未确认可留空": [
    "Leave blank if unconfirmed",
    "Déjalo en blanco si no está confirmado"
  ],
  "拍号": [
    "Time signature",
    "Compás"
  ],
  "手动文档从单旋律声部开始，可用参考音色检查音高与时长。MIDI 乐器编号不会改变参考音色。": [
    "A manual document starts with one melody voice. Use the reference tone to check pitches and durations. MIDI instrument numbers do not change the reference tone.",
    "Un documento manual empieza con una voz melódica. Usa el timbre de referencia para comprobar alturas y duraciones. Los números de instrumento MIDI no cambian ese timbre."
  ],
  "创建空白手动音符文档": [
    "Create a blank manual note document",
    "Crear un documento manual de notas vacío"
  ],
  "已有原始转录快照": [
    "Existing raw transcription snapshots",
    "Instantáneas originales de transcripción existentes"
  ],
  "请选择已保存的原始输出": [
    "Select a saved raw result",
    "Selecciona un resultado original guardado"
  ],
  "从所选快照创建校订副本": [
    "Create a correction copy from this snapshot",
    "Crear una copia de corrección desde esta instantánea"
  ],
  "由你确认速度与拍号": [
    "Confirm tempo and time signature yourself",
    "Confirma el tempo y el compás"
  ],
  "确认速度 / BPM": [
    "Confirm tempo / BPM",
    "Confirmar tempo / BPM"
  ],
  "校订确认速度BPM": [
    "Correction tempo confirmation in BPM",
    "Confirmación del tempo de corrección en BPM"
  ],
  "确认拍号": [
    "Confirm time signature",
    "Confirmar compás"
  ],
  "校订确认拍号": [
    "Correction time signature confirmation",
    "Confirmación del compás de corrección"
  ],
  "这里由你确认，不是自动测量。确认会替换当前速度与拍号，保留音符演奏秒；已有独立谱面需要重新生成。": [
    "These values are confirmed by you, not measured automatically. Confirmation replaces the current tempo and time signature while preserving note timing in seconds. Regenerate any existing separate score.",
    "Tú confirmas estos valores; no se miden automáticamente. La confirmación sustituye el tempo y el compás actuales y conserva los tiempos de las notas en segundos. Deberás regenerar la partitura independiente existente."
  ],
  "确认速度与拍号": [
    "Confirm tempo and time signature",
    "Confirmar tempo y compás"
  ],
  "原始结果只读，请先创建校订分支再确认速度与拍号。": [
    "The raw result is read-only. Create a correction branch before confirming tempo and time signature.",
    "El resultado original es de solo lectura. Crea una rama de corrección antes de confirmar el tempo y el compás."
  ],
  "在当前时间新增音符": [
    "Add a note at the current time",
    "Añadir una nota en la posición actual"
  ],
  "生成独立十六分网格谱面": [
    "Generate a separate sixteenth-note grid score",
    "Generar una partitura independiente con cuadrícula de semicorcheas"
  ],
  "导出固定版本 MIDI": [
    "Export fixed-version MIDI",
    "Exportar MIDI de la versión fijada"
  ],
  "已有独立量化谱面，演奏时间保持": [
    "Separate quantized score available; performance timing preserved",
    "Partitura cuantizada independiente disponible; tiempos de interpretación conservados"
  ],
  "演奏时间未量化": [
    "Performance timing is not quantized",
    "Los tiempos de interpretación no están cuantizados"
  ],
  "音符试听与原音对比": [
    "Note audition and source audio comparison",
    "Escucha de notas y comparación con el audio original"
  ],
  "试听音符修改": [
    "Audition note edits",
    "Escuchar los cambios en las notas"
  ],
  "试听方式": [
    "Audition mode",
    "Modo de escucha"
  ],
  "音符试听方式": [
    "Note audition mode",
    "Modo de escucha de notas"
  ],
  "参考音色 · 随音符修改变化": [
    "Reference tone · follows note edits",
    "Timbre de referencia · sigue los cambios de las notas"
  ],
  "原录音 · 保持原来的声音": [
    "Original recording · sound unchanged",
    "Grabación original · sonido sin cambios"
  ],
  "文档位置 {value0} / {value1}  秒 · {value2}": [
    "Document position {value0} / {value1} seconds · {value2}",
    "Posición en el documento {value0} / {value1} segundos · {value2}"
  ],
  "正在准备试听，可取消": [
    "Preparing audition; you can cancel",
    "Preparando la escucha; puedes cancelar"
  ],
  "正在试听": [
    "Playing",
    "Reproduciendo"
  ],
  "已暂停": [
    "Paused",
    "En pausa"
  ],
  "试听当前位置起30秒": [
    "Play 30 seconds from here",
    "Escuchar 30 segundos desde aquí"
  ],
  "试听完整音符（最多3分钟）": [
    "Play all notes (up to 3 minutes)",
    "Escuchar todas las notas (hasta 3 minutos)"
  ],
  "取消生成／暂停试听": [
    "Cancel rendering / pause audition",
    "Cancelar generación / pausar escucha"
  ],
  "回到文档开头": [
    "Go to document start",
    "Ir al inicio del documento"
  ],
  "参考音色按演奏秒、音高、力度与 CC64 基础延音发声，用于校订比对；CC67 弱音踏板保留供 MIDI／谱面导出，参考音色暂不模拟。音色不模拟钢琴、古筝或 MIDI 指定乐器。原录音不随音符修改变化。编排页的 WAV 导出保存工程音轨混音。": [
    "The reference tone follows performance times, pitch, velocity and basic CC64 sustain for correction checks. CC67 soft pedal is preserved for MIDI and score export but is not simulated in the reference tone. This tone does not imitate piano, guzheng or the MIDI instrument. The original recording does not follow note edits. WAV export on the arrangement page saves the project's audio-track mix.",
    "El timbre de referencia sigue los tiempos, alturas, velocidades MIDI y la resonancia básica CC64 para comprobar las correcciones. El pedal suave CC67 se conserva al exportar MIDI o partituras, pero no se simula en este timbre. No imita al piano, guzheng ni al instrumento MIDI. La grabación original no cambia con las notas. La exportación WAV de la página de arreglo guarda la mezcla de pistas de audio del proyecto."
  ],
  "文档超过3分钟，请定位后分段试听；完整试听不会截短作品。": [
    "This document is longer than 3 minutes. Seek and audition it in sections; full audition will not truncate the work.",
    "El documento dura más de 3 minutos. Sitúate y escúchalo por fragmentos; la escucha completa no recortará la obra."
  ],
  "最近实际排程：{value0}  · 文档 {value1}—{value2}  秒 · 来源帧 {value3}—{value4} / {value5} Hz{value6}": [
    "Last scheduled playback: {value0} · document {value1}–{value2} seconds · source frames {value3}–{value4} / {value5} Hz{value6}",
    "Última reproducción programada: {value0} · documento {value1}–{value2} segundos · muestras originales {value3}–{value4} / {value5} Hz{value6}"
  ],
  "原录音": [
    "Original recording",
    "Grabación original"
  ],
  "参考音色": [
    "Reference tone",
    "Timbre de referencia"
  ],
  " · 此段参考音色为静音": [
    " · this reference-tone excerpt is silent",
    " · este fragmento del timbre de referencia está en silencio"
  ],
  "固定音符参考WAV保存": [
    "Save fixed note reference WAV",
    "Guardar WAV de referencia de notas fijadas"
  ],
  "导出固定音符参考 WAV 文件": [
    "Export fixed note reference WAV",
    "Exportar WAV de referencia de notas fijadas"
  ],
  "文档开始秒": [
    "Document start in seconds",
    "Inicio en el documento, en segundos"
  ],
  "参考WAV开始秒": [
    "Reference WAV start in seconds",
    "Inicio del WAV de referencia en segundos"
  ],
  "文档结束秒": [
    "Document end in seconds",
    "Fin en el documento, en segundos"
  ],
  "参考WAV结束秒": [
    "Reference WAV end in seconds",
    "Fin del WAV de referencia en segundos"
  ],
  "分段渲染长片段": [
    "Render long excerpts in chunks",
    "Generar fragmentos largos por partes"
  ],
  "勾选后按小段生成同一份参考音色 WAV，最长180秒。只影响新导出；查看或重试已有任务时，沿用原任务的生成方式。": [
    "Render the same reference-tone WAV in small chunks, up to 180 seconds. This only affects new exports; viewing or retrying a task keeps its original rendering method.",
    "Genera el mismo WAV de referencia en partes pequeñas, hasta 180 segundos. Solo afecta a las exportaciones nuevas; al consultar o reintentar una tarea se conserva su método original."
  ],
  "按当前音符的演奏秒生成参考音色，最多180秒；无需确认速度或生成谱面。固定快照、PCM16 WAV 与来源清单随本次文件导出保留；导出完成后可另行保存到素材库，继续编辑不替换固定输入。": [
    "Render a reference tone from the current notes' performance times, up to 180 seconds. Tempo confirmation and score generation are not required. The export retains its fixed snapshot, PCM16 WAV and source manifest. You can save it to the asset library afterward; further edits do not replace the fixed input.",
    "Genera un timbre de referencia desde los tiempos de las notas actuales, hasta 180 segundos. No hace falta confirmar el tempo ni generar una partitura. La exportación conserva su instantánea fijada, WAV PCM16 y manifiesto de origen. Después puedes guardarla en la biblioteca de recursos; las ediciones posteriores no sustituyen la entrada fijada."
  ],
  "此文件用于校订比对，不包含原录音，也不是编排页的音轨混音；音色不模拟钢琴、古筝或 MIDI 指定乐器。静音范围会如实记录，音乐质量仍需试听。": [
    "This file is for checking corrections. It contains neither the original recording nor the arrangement page's audio mix. Its tone does not imitate piano, guzheng or the MIDI instrument. Silent ranges are recorded as such; musical quality still needs listening review.",
    "Este archivo sirve para comprobar correcciones. No contiene la grabación original ni la mezcla de audio de la página de arreglo. Su timbre no imita al piano, guzheng ni al instrumento MIDI. Los intervalos silenciosos se registran como tales; la calidad musical requiere escucha."
  ],
  "导出固定音符参考WAV文件": [
    "Export fixed note reference WAV",
    "Exportar WAV de referencia de notas fijadas"
  ],
  "正在处理固定参考 WAV 请求；可在下方查看已建立的任务。": [
    "Processing the fixed reference WAV request. Existing tasks are shown below.",
    "Procesando la solicitud del WAV de referencia fijado. Las tareas creadas se muestran abajo."
  ],
  "固定版本谱面导出": [
    "Fixed-version score export",
    "Exportación de partitura de versión fijada"
  ],
  "导出固定版本谱面": [
    "Export a fixed-version score",
    "Exportar una partitura de versión fijada"
  ],
  "谱面标题": [
    "Score title",
    "Título de la partitura"
  ],
  "谱面导出标题": [
    "Score export title",
    "Título para exportar la partitura"
  ],
  "谱表排列": [
    "Staff layout",
    "Disposición de pentagramas"
  ],
  "分声部谱表": [
    "Separate staves by voice",
    "Pentagramas separados por voz"
  ],
  "钢琴双谱表": [
    "Piano grand staff",
    "Sistema de piano de dos pentagramas"
  ],
  "钢琴双谱表声部映射": [
    "Piano grand staff voice mapping",
    "Asignación de voces al sistema de piano"
  ],
  "所有现有声部必须明确分配给右手和左手，同属一个钢琴声部的上下两行谱表；不按名称或音高猜测，也不会略去未分配的声部。": [
    "Assign all existing voices explicitly to the right and left hands, forming the upper and lower staves of one piano part. No assignments are guessed from names or pitches, and no unassigned voice is omitted.",
    "Asigna explícitamente todas las voces existentes a las manos derecha e izquierda, en los pentagramas superior e inferior de una parte de piano. No se deducen asignaciones por nombres o alturas ni se omiten voces sin asignar."
  ],
  "右手声部": [
    "Right-hand voice",
    "Voz de la mano derecha"
  ],
  "右手谱表声部": [
    "Right-hand staff voice",
    "Voz del pentagrama de la mano derecha"
  ],
  "请明确选择右手": [
    "Choose the right hand explicitly",
    "Elige explícitamente la mano derecha"
  ],
  "原右手声部已不存在": [
    "Previous right-hand voice no longer exists",
    "La voz anterior de la mano derecha ya no existe"
  ],
  "左手声部": [
    "Left-hand voice",
    "Voz de la mano izquierda"
  ],
  "左手谱表声部或空左手": [
    "Left-hand staff voice or empty left hand",
    "Voz del pentagrama izquierdo o mano izquierda vacía"
  ],
  "请选择左手或明确空左手": [
    "Choose the left hand or explicitly leave it empty",
    "Elige la mano izquierda o déjala vacía explícitamente"
  ],
  "空左手（只适用于仅一个右手声部）": [
    "Empty left hand (only with one right-hand voice)",
    "Mano izquierda vacía (solo con una voz para la derecha)"
  ],
  "原左手声部已不存在": [
    "Previous left-hand voice no longer exists",
    "La voz anterior de la mano izquierda ya no existe"
  ],
  "已保存钢琴改编记录的分手建议：右手“{value0}”； 左手{value1}。这是生成时的角色记录，可修改。": [
    "Hand assignments from the saved piano arrangement: right hand “{value0}”; left hand {value1}. These roles were recorded during generation and can be changed.",
    "Asignación de manos del arreglo de piano guardado: derecha «{value0}»; izquierda {value1}. Estos papeles se registraron al generar el arreglo y se pueden cambiar."
  ],
  "当前不存在的声部": [
    "Voice no longer present",
    "Voz que ya no existe"
  ],
  "为空": [
    "empty",
    "vacía"
  ],
  "采用已保存记录的左右手建议": [
    "Use the saved hand assignments",
    "Usar la asignación de manos guardada"
  ],
  "此建议与当前声部不匹配：{value0}。请手动选择。": [
    "This suggestion does not match the current voices: {value0}. Choose manually.",
    "La sugerencia no coincide con las voces actuales: {value0}. Elige manualmente."
  ],
  "当前左右手取自已保存的钢琴改编记录；修改任一角色后按你的选择导出。": [
    "The current hand assignments come from the saved piano arrangement. Changing either role makes export use your selections.",
    "La asignación actual de manos procede del arreglo de piano guardado. Si cambias algún papel, la exportación usará tus elecciones."
  ],
  "选择空左手只适用于一个右手声部；将保留使用低音谱号 F4 的空下谱表。现有各声部的谱号仍须在下方逐项明确选择。": [
    "An empty left hand is available only with one right-hand voice. An empty lower staff with bass clef F4 is retained. You must still choose each existing voice's clef below.",
    "La mano izquierda vacía solo está disponible con una voz para la derecha. Se conserva un pentagrama inferior vacío con clave de fa F4. Debes elegir abajo la clave de cada voz existente."
  ],
  " 的谱号": [
    " · clef",
    " · clave"
  ],
  "{voice} 的谱号": [
    "Clef for {voice}",
    "Clave de {voice}"
  ],
  "声部 {value0} 谱号": [
    "Clef for voice {value0}",
    "Clave de la voz {value0}"
  ],
  "请明确选择谱号": [
    "Choose a clef explicitly",
    "Elige explícitamente una clave"
  ],
  "高音谱号 G2": [
    "Treble clef G2",
    "Clave de sol G2"
  ],
  "低音谱号 F4": [
    "Bass clef F4",
    "Clave de fa F4"
  ],
  "中音谱号 C3": [
    "Alto clef C3",
    "Clave de do en tercera C3"
  ],
  "次中音谱号 C4": [
    "Tenor clef C4",
    "Clave de do en cuarta C4"
  ],
  "{value0}。导出会保留演奏秒与独立谱面，不暗填速度或谱号。": [
    "{value0}. Export preserves performance times and the separate score; it does not fill in tempo or clefs implicitly.",
    "{value0}. La exportación conserva los tiempos de interpretación y la partitura independiente; no introduce tempo ni claves de forma implícita."
  ],
  "正在读取谱面引擎状态…": [
    "Checking the notation engine…",
    "Comprobando el motor de notación…"
  ],
  "谱面 PDF 引擎可用；排版与音乐质量仍待人工核对": [
    "Score PDF engine ready; layout and musical quality still need human review",
    "Motor de PDF de partituras disponible; la maquetación y la calidad musical requieren revisión"
  ],
  "谱面 PDF 引擎不可用：{value0}": [
    "Score PDF engine unavailable: {value0}",
    "Motor de PDF de partituras no disponible: {value0}"
  ],
  "刷新谱面引擎状态": [
    "Refresh notation engine status",
    "Actualizar el estado del motor de notación"
  ],
  "导出固定版本 MusicXML": [
    "Export fixed-version MusicXML",
    "Exportar MusicXML de la versión fijada"
  ],
  "导出固定版本 MusicXML 与 PDF": [
    "Export fixed-version MusicXML and PDF",
    "Exportar MusicXML y PDF de la versión fijada"
  ],
  "MusicXML 使用已确认的独立谱面；PDF 另外需要真实排版与打印引擎。原音频试听不会随着音符修改改变。": [
    "MusicXML uses the confirmed separate score. PDF additionally requires the layout and print engine. Source audio playback does not change when notes are edited.",
    "MusicXML usa la partitura independiente confirmada. PDF necesita además el motor de maquetación e impresión. La reproducción del audio original no cambia al editar las notas."
  ],
  "当前是可编辑的校订副本；创建副本不代表已核验准确。请对照原录音检查音高、起止与声部，再保存命名快照供游戏和乐器分别派生。": [
    "This is an editable correction copy; creating it does not verify accuracy. Check pitch, note boundaries and voices against the original recording, then save a named snapshot for separate game and instrument arrangements.",
    "Esta es una copia de corrección editable; crearla no verifica su exactitud. Comprueba alturas, inicios, finales y voces frente a la grabación original y guarda una instantánea con nombre para crear arreglos de juego e instrumentos por separado."
  ],
  "可分别保存音符参考 WAV、演奏 MIDI 与派生的 MusicXML／谱面 PDF；导出绑定固定版本，继续编辑不改本次固定输入。谱面仍需人工读谱核对。": [
    "Save note reference WAV, performance MIDI and derived MusicXML / score PDF separately. Each export uses a fixed version; further edits do not alter its input. The score still needs human reading review.",
    "Guarda por separado el WAV de referencia, MIDI de interpretación y MusicXML / PDF de partitura derivados. Cada exportación usa una versión fijada; las ediciones posteriores no cambian su entrada. La partitura necesita revisión de lectura."
  ],
  "音符参考WAV任务与恢复": [
    "Note reference WAV tasks and recovery",
    "Tareas de WAV de referencia y recuperación"
  ],
  "固定参考 WAV 任务与恢复": [
    "Fixed reference WAV tasks and recovery",
    "Tareas de WAV de referencia fijado y recuperación"
  ],
  "当前音符参考WAV任务": [
    "Current note reference WAV task",
    "Tarea actual de WAV de referencia de notas"
  ],
  "参考 WAV 任务需要核实": [
    "Reference WAV task needs checking",
    "Hay que comprobar la tarea de WAV de referencia"
  ],
  "固定文档范围：{value0}—{value1}  秒 · 参考音色 · PCM16 / 48kHz": [
    "Fixed document range: {value0}–{value1} seconds · reference tone · PCM16 / 48 kHz",
    "Intervalo fijado del documento: {value0}–{value1} segundos · timbre de referencia · PCM16 / 48 kHz"
  ],
  "固定生成方式：{value0}；重试沿用此方式。": [
    "Fixed rendering method: {value0}. Retries keep this method.",
    "Método de generación fijado: {value0}. Se mantiene al reintentar."
  ],
  "常规渲染": [
    "Standard rendering",
    "Generación estándar"
  ],
  "查看固定任务来源": [
    "View fixed task source",
    "Ver el origen de la tarea fijada"
  ],
  "原分支 {value0}  · 音符文档 {value1}": [
    "Original branch {value0} · note document {value1}",
    "Rama original {value0} · documento de notas {value1}"
  ],
  "文件 {value0}": [
    "File {value0}",
    "Archivo {value0}"
  ],
  "刷新参考 WAV 任务": [
    "Refresh reference WAV task",
    "Actualizar la tarea de WAV de referencia"
  ],
  "取消当前参考 WAV 任务": [
    "Cancel current reference WAV task",
    "Cancelar la tarea actual de WAV de referencia"
  ],
  "重新批准原目标并重试参考 WAV": [
    "Reapprove the original destination and retry reference WAV",
    "Volver a autorizar el destino original y reintentar el WAV de referencia"
  ],
  "查看已导出文件与凭据": [
    "View exported files and receipts",
    "Ver archivos exportados y comprobantes"
  ],
  "{value0} · {value1}  字节": [
    "{value0} · {value1} bytes",
    "{value0} · {value1} bytes"
  ],
  "文件导出完成不代表已回库。下方按钮会将固定 WAV 和来源清单一起保存到素材库并附到工程。": [
    "Exporting a file does not save it to the library. The button below saves the fixed WAV and source manifest to the asset library and attaches them to the project.",
    "Exportar el archivo no lo guarda en la biblioteca. El botón de abajo guarda el WAV fijado y su manifiesto de origen en la biblioteca de recursos y los adjunta al proyecto."
  ],
  "参考WAV回库状态": [
    "Reference WAV library save status",
    "Estado de guardado del WAV de referencia en la biblioteca"
  ],
  "参考音色 WAV 与来源清单已保存到素材库，并附到工程": [
    "Reference-tone WAV and source manifest saved to the asset library and attached to the project",
    "WAV del timbre de referencia y manifiesto de origen guardados en la biblioteca de recursos y adjuntados al proyecto"
  ],
  "正在保存参考 WAV 与来源清单，尚未确认回库": [
    "Saving reference WAV and source manifest; library save not yet confirmed",
    "Guardando el WAV de referencia y el manifiesto de origen; el guardado en la biblioteca aún no está confirmado"
  ],
  "回库提交结果尚未核定，请先核对状态；不会显示已保存": [
    "Library save outcome is unconfirmed. Check the status; it will not be marked as saved yet",
    "El resultado del guardado en la biblioteca no está confirmado. Comprueba el estado; aún no se marcará como guardado"
  ],
  "参考 WAV 回库未完成": [
    "Reference WAV library save incomplete",
    "Guardado del WAV de referencia en la biblioteca incompleto"
  ],
  "此任务尚未确认保存到素材库": [
    "This task is not confirmed as saved to the asset library",
    "No se ha confirmado el guardado de esta tarea en la biblioteca de recursos"
  ],
  "重试保存到素材库（原请求）": [
    "Retry library save (original request)",
    "Reintentar guardado en biblioteca (solicitud original)"
  ],
  "保存参考音色 WAV 到素材库并附到工程": [
    "Save reference-tone WAV to the library and attach to project",
    "Guardar WAV de referencia en biblioteca y adjuntar al proyecto"
  ],
  "核对素材库保存状态": [
    "Check asset library save status",
    "Comprobar el estado del guardado en la biblioteca"
  ],
  "查看持久回库记录": [
    "View persistent library save record",
    "Ver el registro persistente del guardado en biblioteca"
  ],
  "记录 {value0}": [
    "Record {value0}",
    "Registro {value0}"
  ],
  "来源任务 {value0}": [
    "Source task {value0}",
    "Tarea de origen {value0}"
  ],
  "WAV 素材 {value0}": [
    "WAV asset {value0}",
    "Recurso WAV {value0}"
  ],
  "来源清单素材 {value0}": [
    "Source manifest asset {value0}",
    "Recurso de manifiesto de origen {value0}"
  ],
  "刷新参考 WAV 历史": [
    "Refresh reference WAV history",
    "Actualizar el historial de WAV de referencia"
  ],
  "查看历史不会生成声音或切换工程。失败、取消或中断任务须回到原分支与文档明确重试，保留原快照、范围、音色和文件名，重新批准原目录；不会把后来编辑替换进原任务。": [
    "Viewing history does not render audio or switch projects. Retry failed, cancelled or interrupted tasks explicitly from the original branch and document. Retries retain the original snapshot, range, tone and file name and ask for the original directory again; later edits do not replace the original task input.",
    "Consultar el historial no genera audio ni cambia de proyecto. Reintenta explícitamente las tareas fallidas, canceladas o interrumpidas desde la rama y el documento originales. Se conservan la instantánea, intervalo, timbre y nombre originales y se vuelve a autorizar el directorio; las ediciones posteriores no sustituyen la entrada de la tarea."
  ],
  "正在读取参考 WAV 历史…": [
    "Loading reference WAV history…",
    "Cargando el historial de WAV de referencia…"
  ],
  "当前工程尚无参考 WAV 文件导出任务。": [
    "This project has no reference WAV export tasks.",
    "Este proyecto aún no tiene tareas de exportación de WAV de referencia."
  ],
  "文件已导出": [
    "File exported",
    "Archivo exportado"
  ],
  "失败": [
    "Failed",
    "Error"
  ],
  "执行中": [
    "Running",
    "En curso"
  ],
  "任务与固定版本": [
    "Task and fixed version",
    "Tarea y versión fijada"
  ],
  "文档范围 {value0}—{value1}  秒": [
    "Document range {value0}–{value1} seconds",
    "Intervalo del documento {value0}–{value1} segundos"
  ],
  "固定生成方式：{value0}": [
    "Fixed rendering method: {value0}",
    "Método de generación fijado: {value0}"
  ],
  "查看固定参考 WAV 任务": [
    "View fixed reference WAV task",
    "Ver la tarea de WAV de referencia fijado"
  ],
  "仅显示最近20项；更早任务仍保存在本地库中。": [
    "Showing the latest 20 tasks. Older tasks remain in the local library.",
    "Se muestran las últimas 20 tareas. Las anteriores siguen en la biblioteca local."
  ],
  "谱面导出任务": [
    "Score export tasks",
    "Tareas de exportación de partituras"
  ],
  "固定谱面任务与恢复": [
    "Fixed score tasks and recovery",
    "Tareas de partitura fijada y recuperación"
  ],
  "当前谱面导出任务": [
    "Current score export task",
    "Tarea actual de exportación de partitura"
  ],
  "固定谱面成果已保存": [
    "Fixed score output saved",
    "Resultado de partitura fijada guardado"
  ],
  "等待谱面导出": [
    "Waiting for score export",
    "Esperando la exportación de partitura"
  ],
  "正在生成固定谱面": [
    "Rendering the fixed score",
    "Generando la partitura fijada"
  ],
  "谱面导出失败": [
    "Score export failed",
    "La exportación de partitura ha fallado"
  ],
  "上一笔声部提交失败，当前输入已保留：{detail}": [
    "The last voice update failed. Your input is kept: {detail}",
    "La última actualización de voz falló. Se conserva lo escrito: {detail}"
  ],
  "声部管理": [
    "Voice management",
    "Gestión de voces"
  ],
  "名称去除首尾空格后需为 1—200 个字符。可在音符属性中选择声部；修改声部后需重新量化谱面。": [
    "Names must contain 1–200 characters after trimming spaces. Choose a voice in note properties; re-quantize the score after changing voices.",
    "Los nombres deben tener entre 1 y 200 caracteres sin espacios al principio ni al final. Elige la voz en las propiedades de la nota; vuelve a cuantizar la partitura después de cambiar las voces."
  ],
  "新声部名称": [
    "New voice name",
    "Nombre de la nueva voz"
  ],
  "新增声部": [
    "Add voice",
    "Añadir voz"
  ],
  "清空新增输入": [
    "Clear new voice name",
    "Borrar nombre nuevo"
  ],
  "当前不能继续新增声部，最多可有 16 个声部。": [
    "No more voices can be added. The limit is 16.",
    "No se pueden añadir más voces. El límite es 16."
  ],
  "声部 {number} 名称": [
    "Voice {number} name",
    "Nombre de la voz {number}"
  ],
  "{notes} 个音符 · {pedal} 个踏板事件": [
    "Notes: {notes} · Pedal events: {pedal}",
    "Notas: {notes} · Eventos de pedal: {pedal}"
  ],
  "工程中的此声部已变化，输入已保留，请重载名称。": [
    "This voice has changed in the project. Your input is kept; reload the name.",
    "Esta voz ha cambiado en el proyecto. Se conserva lo escrito; vuelve a cargar el nombre."
  ],
  "提交重命名": [
    "Apply new name",
    "Aplicar nombre"
  ],
  "重载名称": [
    "Reload name",
    "Recargar nombre"
  ],
  "删除空声部": [
    "Delete empty voice",
    "Eliminar voz vacía"
  ],
  "有音符或踏板引用，不能删除。": [
    "Cannot delete a voice used by notes or pedal events.",
    "No se puede eliminar una voz utilizada por notas o eventos de pedal."
  ],
  "至少保留一个声部。": [
    "Keep at least one voice.",
    "Debe quedar al menos una voz."
  ],
  "核对工程读回": [
    "Check project update",
    "Comprobar actualización"
  ],
  "名称去除首尾空格后需为 1—200 个字符。": [
    "The name must contain 1–200 characters after trimming spaces.",
    "El nombre debe tener entre 1 y 200 caracteres sin espacios al principio ni al final."
  ],
  "工程已读回上一笔声部修改，谱面需重新量化。": [
    "The project now reflects the last voice update. Re-quantize the score.",
    "El proyecto ya refleja la última actualización de voz. Vuelve a cuantizar la partitura."
  ],
  "正在提交声部修改…": [
    "Submitting voice changes…",
    "Enviando los cambios de voz…"
  ],
  "请求已完成，等待工程读回；当前输入已保留。": [
    "The request is complete. Waiting for the project to reflect the change; your input is kept.",
    "La solicitud ha finalizado. Esperando que el proyecto refleje el cambio; se conserva lo escrito."
  ],
  "最多可有 16 个声部，当前无法继续新增。": [
    "The limit is 16 voices. No more can be added.",
    "El límite es 16 voces. No se pueden añadir más."
  ],
  "这次新增已出现在工程中，请核对后清空输入，再新增其他声部。": [
    "This voice is already in the project. Check it and clear the input before adding another voice.",
    "Esta voz ya está en el proyecto. Compruébala y borra el campo antes de añadir otra."
  ],
  "当前声部已变化，请重载名称后再提交。": [
    "This voice has changed. Reload its name before submitting.",
    "Esta voz ha cambiado. Vuelve a cargar su nombre antes de enviarlo."
  ],
  "工程中的此声部已变化，输入已保留，请重载名称后再提交。": [
    "This voice has changed in the project. Your input is kept; reload the name before submitting.",
    "Esta voz ha cambiado en el proyecto. Se conserva lo escrito; vuelve a cargar el nombre antes de enviarlo."
  ],
  "名称与当前工程相同，无需提交。": [
    "The name is unchanged. Nothing needs to be submitted.",
    "El nombre no ha cambiado. No hay nada que enviar."
  ],
  "此声部已不在当前工程中。": [
    "This voice is no longer in the current project.",
    "Esta voz ya no está en el proyecto actual."
  ],
  "此声部仍被音符或踏板事件引用，不能删除。": [
    "This voice is still used by notes or pedal events and cannot be deleted.",
    "Esta voz sigue siendo utilizada por notas o eventos de pedal y no se puede eliminar."
  ],
  "尚未在工程中读回本次变更，输入已保留；请先刷新工程再继续。": [
    "This change is not yet reflected in the project. Your input is kept; refresh the project before continuing.",
    "El proyecto todavía no refleja este cambio. Se conserva lo escrito; actualiza el proyecto antes de continuar."
  ],
  "本次分配未确认，筛选与选择草稿已保留：{detail}": [
    "This assignment is unconfirmed. Your filter and selection drafts are kept: {detail}",
    "La asignación no está confirmada. Se conservan los filtros y la selección: {detail}"
  ],
  "批量筛选与声部分配": [
    "Batch note filtering and voice assignment",
    "Filtrar notas y asignar voces en lote"
  ],
  "批量整理声部 · 筛选、预览并分配音符": [
    "Organize voices · Filter, preview and assign notes",
    "Organizar voces · Filtrar, previsualizar y asignar notas"
  ],
  "只按你填写的条件筛选，不自动识别旋律。分配只改变声部，音高、起音、时长和原始快照保持。": [
    "Only your filter criteria are used; the melody is not detected automatically. Assignment changes only the voice, keeping pitch, onset, duration and the original snapshot.",
    "Solo se aplican los filtros que indiques; no se detecta la melodía automáticamente. La asignación solo cambia la voz y conserva la altura, el inicio, la duración y la instantánea original."
  ],
  "原始音符只读：可以查看筛选结果，创建校订分支后才能分配声部。": [
    "Original notes are read-only. You can view filter results; create a correction branch before assigning voices.",
    "Las notas originales son de solo lectura. Puedes ver los resultados del filtro; crea una rama de corrección antes de asignar voces."
  ],
  "筛选条件": [
    "Filter criteria",
    "Criterios de filtrado"
  ],
  "现有声部": [
    "Existing voice",
    "Voz existente"
  ],
  "全部现有声部": [
    "All existing voices",
    "Todas las voces existentes"
  ],
  "原声部已不存在，请重选": [
    "The original voice no longer exists. Choose again.",
    "La voz original ya no existe. Elige otra."
  ],
  "起音开始 / 秒": [
    "Onset from (s)",
    "Inicio de nota desde (s)"
  ],
  "起音结束 / 秒": [
    "Onset before (s)",
    "Inicio de nota antes de (s)"
  ],
  "最低 MIDI 音高": [
    "Lowest MIDI pitch",
    "Altura MIDI mínima"
  ],
  "最高 MIDI 音高": [
    "Highest MIDI pitch",
    "Altura MIDI máxima"
  ],
  "按起音时间筛选：包含开始秒，不包含结束秒；音高包含上下界，按 MIDI 整数音高匹配，音分保持原值。": [
    "Filter by note onset: include the start time and exclude the end time. Both pitch limits are included; match integer MIDI pitches and keep cents unchanged.",
    "Se filtra por el inicio de la nota: se incluye el tiempo inicial y se excluye el final. Se incluyen ambos límites de altura; se comparan los valores MIDI enteros y se conservan los cents."
  ],
  "预览匹配音符": [
    "Preview matching notes",
    "Previsualizar notas coincidentes"
  ],
  "筛选结果": [
    "Filter results",
    "Resultados del filtro"
  ],
  "匹配 {matched} 个音符 · 已选 {selected} 个": [
    "Matching notes: {matched} · Selected: {selected}",
    "Notas coincidentes: {matched} · Seleccionadas: {selected}"
  ],
  "匹配 {matched} 个音符 · 已选 {selected} 个 · 预览已过期，请重新预览": [
    "Matching notes: {matched} · Selected: {selected} · Preview is out of date; preview again",
    "Notas coincidentes: {matched} · Seleccionadas: {selected} · La vista previa está desactualizada; vuelve a generarla"
  ],
  "选择全部匹配": [
    "Select all matches",
    "Seleccionar todas las coincidencias"
  ],
  "清空选择": [
    "Clear selection",
    "Borrar selección"
  ],
  "匹配超过 {limit} 个，请缩小范围或逐个选择，未截断结果。": [
    "More than {limit} notes match. Narrow the filter or select notes individually; results have not been truncated.",
    "Coinciden más de {limit} notas. Reduce el filtro o selecciona las notas individualmente; no se han recortado los resultados."
  ],
  "没有匹配音符，请调整筛选条件。": [
    "No notes match. Adjust the filter criteria.",
    "No hay notas coincidentes. Ajusta los criterios de filtrado."
  ],
  "精确音符 ID（第 {page} / {pages} 页，每页 {pageSize} 项）": [
    "Exact note IDs (page {page} of {pages}, {pageSize} per page)",
    "IDs exactos de notas (página {page} de {pages}, {pageSize} por página)"
  ],
  "选择": [
    "Select",
    "Seleccionar"
  ],
  "音符 ID": [
    "Note ID",
    "ID de nota"
  ],
  "当前声部": [
    "Current voice",
    "Voz actual"
  ],
  "起音 / 秒": [
    "Onset (s)",
    "Inicio de nota (s)"
  ],
  "MIDI 音高": [
    "MIDI pitch",
    "Altura MIDI"
  ],
  "选择音符 {id}": [
    "Select note {id}",
    "Seleccionar nota {id}"
  ],
  "声部已变化": [
    "Voice has changed",
    "La voz ha cambiado"
  ],
  "（{cents} 音分）": [
    " ({cents} cents)",
    " ({cents} cents)"
  ],
  "上一页匹配音符": [
    "Previous matching notes",
    "Notas coincidentes anteriores"
  ],
  "下一页匹配音符": [
    "Next matching notes",
    "Notas coincidentes siguientes"
  ],
  "查看全部已选音符 ID（{count}）": [
    "View all selected note IDs ({count})",
    "Ver todos los IDs de notas seleccionadas ({count})"
  ],
  "分配到已有声部": [
    "Assign to an existing voice",
    "Asignar a una voz existente"
  ],
  "目标声部（明确选择）": [
    "Target voice (choose explicitly)",
    "Voz de destino (elige una)"
  ],
  "请选择目标声部": [
    "Choose a target voice",
    "Elige una voz de destino"
  ],
  "原目标声部已不存在，请重选": [
    "The original target voice no longer exists. Choose again.",
    "La voz de destino original ya no existe. Elige otra."
  ],
  "一次分配所选音符": [
    "Assign selected notes together",
    "Asignar las notas seleccionadas juntas"
  ],
  "需要新声部时，先在声部管理中创建，再重新预览。单次最多 {limit} 个音符。": [
    "Need a new voice? Create it in Voice management, then preview again. Assign up to {limit} notes at a time.",
    "Si necesitas una voz nueva, créala en Gestión de voces y vuelve a generar la vista previa. Puedes asignar hasta {limit} notas a la vez."
  ],
  "已选 {selected} 个，实际需改变声部 {changed} 个；已属于目标声部的音符保持。": [
    "Selected: {selected}; voice changes needed: {changed}. Notes already in the target voice stay unchanged.",
    "Seleccionadas: {selected}; necesitan cambiar de voz: {changed}. Las notas que ya están en la voz de destino no cambian."
  ],
  "当前工作区或音符文档身份不完整，请重新读取工程。": [
    "The workspace or note document identity is incomplete. Reload the project.",
    "La identidad del espacio de trabajo o del documento de notas está incompleta. Vuelve a cargar el proyecto."
  ],
  "开始时间须填写有限数值。": [
    "Enter a finite number for the start time.",
    "Introduce un número finito para el tiempo inicial."
  ],
  "结束时间须填写有限数值。": [
    "Enter a finite number for the end time.",
    "Introduce un número finito para el tiempo final."
  ],
  "最低音高须填写有限数值。": [
    "Enter a finite number for the lowest pitch.",
    "Introduce un número finito para la altura mínima."
  ],
  "最高音高须填写有限数值。": [
    "Enter a finite number for the highest pitch.",
    "Introduce un número finito para la altura máxima."
  ],
  "时间范围须在 0—{duration} 秒内，结束必须晚于开始。": [
    "The time range must be within 0–{duration} seconds, with the end later than the start.",
    "El intervalo debe estar entre 0 y {duration} segundos, y el final debe ser posterior al inicio."
  ],
  "音高范围须为 0—127 的整数，最低音不能高于最高音。": [
    "Pitch limits must be integers from 0 to 127, with the minimum no higher than the maximum.",
    "Los límites de altura deben ser enteros entre 0 y 127; el mínimo no puede superar el máximo."
  ],
  "筛选声部已不存在，请重新选择。": [
    "The filtered voice no longer exists. Choose again.",
    "La voz del filtro ya no existe. Elige otra."
  ],
  "原始音符只读，请先创建校订分支。": [
    "Original notes are read-only. Create a correction branch first.",
    "Las notas originales son de solo lectura. Crea primero una rama de corrección."
  ],
  "筛选预览已过期：工程、音符或声部发生变化，请重新预览并选择。": [
    "The filter preview is out of date: the project, notes or voices have changed. Preview and select again.",
    "La vista previa está desactualizada: el proyecto, las notas o las voces han cambiado. Vuelve a generar la vista previa y a seleccionar."
  ],
  "没有选中音符，请先预览并明确选择匹配音符。": [
    "No notes are selected. Preview the matches and choose the notes to assign.",
    "No hay notas seleccionadas. Previsualiza las coincidencias y elige las notas que quieras asignar."
  ],
  "单次最多分配 {limit} 个音符，请缩小筛选范围。": [
    "Assign up to {limit} notes at a time. Narrow the filter.",
    "Puedes asignar hasta {limit} notas a la vez. Reduce el filtro."
  ],
  "所选音符 ID 重复，请重新选择。": [
    "The selected note IDs contain duplicates. Select again.",
    "Hay IDs de notas duplicados en la selección. Vuelve a seleccionar."
  ],
  "所选音符不在这次筛选预览中，请重新选择。": [
    "Some selected notes are not in this filter preview. Select again.",
    "Algunas notas seleccionadas no están en esta vista previa. Vuelve a seleccionar."
  ],
  "请明确选择当前文档中的目标声部。": [
    "Choose a target voice from the current document.",
    "Elige una voz de destino del documento actual."
  ],
  "所选音符已不存在，请重新预览。": [
    "A selected note no longer exists. Preview again.",
    "Una nota seleccionada ya no existe. Vuelve a generar la vista previa."
  ],
  "所选音符已经全部属于目标声部，没有需要提交的修改。": [
    "All selected notes already belong to the target voice. There are no changes to submit.",
    "Todas las notas seleccionadas ya pertenecen a la voz de destino. No hay cambios que enviar."
  ],
  "当前音符不可修改，请稍后重试或先创建校订分支。": [
    "These notes cannot be edited now. Try again later or create a correction branch first.",
    "Estas notas no se pueden editar ahora. Inténtalo más tarde o crea primero una rama de corrección."
  ],
  "提交前工程、音符或声部已变化，本次未分配，请重新预览。": [
    "The project, notes or voices changed before submission. Nothing was assigned; preview again.",
    "El proyecto, las notas o las voces cambiaron antes del envío. No se ha asignado nada; vuelve a generar la vista previa."
  ],
  "已从工程读回 {count} 个音符的声部分配。音高和时间保持；已有谱面需要重新生成。": [
    "The project confirms voice assignment for {count} notes. Pitch and timing are unchanged; regenerate the existing score.",
    "El proyecto confirma la asignación de voz de {count} notas. La altura y los tiempos no cambian; vuelve a generar la partitura existente."
  ],
  "请求已返回，但当前工程版本已变化，尚未在当前视图确认本次分配；请核对原分支后重新预览。": [
    "The request returned, but the project version has changed. This view has not confirmed the assignment; check the original branch and preview again.",
    "La solicitud ha respondido, pero la versión del proyecto ha cambiado. Esta vista no ha confirmado la asignación; comprueba la rama original y vuelve a generar la vista previa."
  ],
  "筛选结果已固定，请明确勾选需要分配的音符。": [
    "The filter results are fixed. Select the notes you want to assign.",
    "Los resultados del filtro están fijados. Marca las notas que quieras asignar."
  ],
  "单次最多选择 {limit} 个音符，请缩小范围。": [
    "Select up to {limit} notes at a time. Narrow the range.",
    "Puedes seleccionar hasta {limit} notas a la vez. Reduce el intervalo."
  ],
  "正在提交所选音符的声部分配…": [
    "Submitting voice assignments for the selected notes…",
    "Enviando las asignaciones de voz de las notas seleccionadas…"
  ],
  "请求已返回，等待工程读回；尚未确认保存。": [
    "The request returned. Waiting for the project update; saving is not yet confirmed.",
    "La solicitud ha respondido. Esperando la actualización del proyecto; el guardado aún no está confirmado."
  ],
  "谱面导出已取消": [
    "Score export cancelled",
    "Exportación de partitura cancelada"
  ],
  "谱面导出已中断": [
    "Score export interrupted",
    "Exportación de partitura interrumpida"
  ],
  "固定标题：{value0} · {value1}": [
    "Fixed title: {value0} · {value1}",
    "Título fijado: {value0} · {value1}"
  ],
  "MusicXML 与 PDF": [
    "MusicXML and PDF",
    "MusicXML y PDF"
  ],
  "刷新谱面任务": [
    "Refresh score task",
    "Actualizar la tarea de partitura"
  ],
  "取消当前谱面任务": [
    "Cancel current score task",
    "Cancelar la tarea de partitura actual"
  ],
  "重新批准原目标并重试": [
    "Reapprove original destination and retry",
    "Volver a autorizar el destino original y reintentar"
  ],
  "刷新谱面导出历史": [
    "Refresh score export history",
    "Actualizar el historial de exportación de partituras"
  ],
  "查看已保存任务不会重新计算；仅失败、取消或中断任务可在原分支明确重试。重试保留原快照、标题、谱号与文件名，重新批准原目录。": [
    "Viewing saved tasks does not recalculate them. Only failed, cancelled or interrupted tasks can be explicitly retried from the original branch. Retries keep the original snapshot, title, clefs and file name and require approval of the original directory again.",
    "Consultar tareas guardadas no las recalcula. Solo se pueden reintentar explícitamente las tareas fallidas, canceladas o interrumpidas desde la rama original. Se conservan la instantánea, título, claves y nombre originales y se vuelve a autorizar el directorio original."
  ],
  "正在读取谱面导出历史…": [
    "Loading score export history…",
    "Cargando el historial de exportación de partituras…"
  ],
  "当前工程尚无已保存的谱面导出任务。": [
    "This project has no saved score export tasks.",
    "Este proyecto aún no tiene tareas de exportación de partituras guardadas."
  ],
  "已完成": [
    "Completed",
    "Completado"
  ],
  "查看固定谱面任务": [
    "View fixed score task",
    "Ver la tarea de partitura fijada"
  ],
  "所选音符 · {value0}": [
    "Selected note · {value0}",
    "Nota seleccionada · {value0}"
  ],
  "{value0}  · 通道 {value1}": [
    "{value0} · Channel {value1}",
    "{value0} · Canal {value1}"
  ],
  "细分音 {value0}  音分 · 本次保持": [
    "Microtonal offset {value0} cents · unchanged",
    "Desviación microtonal {value0} cents · sin cambios"
  ],
  "{value0}  个实际音符 · {value1}  个声部 · {value2}": [
    "{value0} notes · {value1} voices · {value2}",
    "{value0} notas · {value1} voces · {value2}"
  ],
  "选择音符后可查看音高、起止、力度与声部。{value0}": [
    "Select a note to view its pitch, start, end, velocity and voice. {value0}",
    "Selecciona una nota para ver su altura, inicio, fin, velocidad MIDI y voz. {value0}"
  ],
  "{value0} · {value1}  个": [
    "{value0} · {value1} notes",
    "{value0} · {value1} notas"
  ],
  "此组没有音符。": [
    "This group has no notes.",
    "Este grupo no tiene notas."
  ],
  "时间为秒；本表显示第 {value0}—{value1}  个，全部 {value2}  个均可翻页查看。": [
    "Times are in seconds. Showing notes {value0}–{value1} of {value2}; use the pages to view every note.",
    "Los tiempos están en segundos. Se muestran las notas {value0}–{value1} de {value2}; usa las páginas para verlas todas."
  ],
  "音符 / 原值": [
    "Note / original values",
    "Nota / valores originales"
  ],
  "音高": [
    "Pitch",
    "Altura"
  ],
  "开始 / 结束": [
    "Start / end",
    "Inicio / fin"
  ],
  "力度 / 声部": [
    "Velocity / voice",
    "Velocidad MIDI / voz"
  ],
  "明确选择": [
    "Explicit selection",
    "Selección explícita"
  ],
  "查看原值与来源": [
    "View original values and source",
    "Ver valores originales y origen"
  ],
  "{value0}分页": [
    "{value0} pagination",
    "Paginación de {value0}"
  ],
  "上一页": [
    "Previous page",
    "Página anterior"
  ],
  "第 {value0} / {value1}  页": [
    "Page {value0} of {value1}",
    "Página {value0} de {value1}"
  ],
  "下一页": [
    "Next page",
    "Página siguiente"
  ],
  "局部重跑比较与明确采纳": [
    "Compare a local rerun and choose changes",
    "Comparar una nueva transcripción local y elegir cambios"
  ],
  "局部重跑后，逐项创建独立候选": [
    "Create an independent candidate from selected local changes",
    "Crear una propuesta independiente con cambios locales seleccionados"
  ],
  "先固定当前校订版本，再从同一原音重跑局部片段。新旧音符由你逐项比较；邻近建议不代表正确音，默认不选择任何改动。": [
    "Fix the current correction version, then transcribe a local excerpt again from the same audio. Compare old and new notes individually. Nearby suggestions are not verified notes; no changes are selected by default.",
    "Fija la versión de corrección actual y vuelve a transcribir un fragmento local del mismo audio. Compara las notas antiguas y nuevas una a una. Las sugerencias cercanas no son notas verificadas; no se seleccionan cambios por defecto."
  ],
  "当前文档保留 {value0}  次明确局部采纳的来源记录。": [
    "This document retains source records for {value0} explicitly applied local changes.",
    "Este documento conserva registros de origen de {value0} aplicaciones explícitas de cambios locales."
  ],
  "1. 保存当前局部校订基准": [
    "1. Save the current local correction baseline",
    "1. Guardar la base de corrección local actual"
  ],
  "查看固定基准与来源": [
    "View fixed baseline and source",
    "Ver la base fijada y su origen"
  ],
  "工程 {value0}  · 分支 {value1}": [
    "Project {value0} · branch {value1}",
    "Proyecto {value0} · rama {value1}"
  ],
  "固定版本 {value0}  · 文档 {value1}": [
    "Fixed version {value0} · document {value1}",
    "Versión fijada {value0} · documento {value1}"
  ],
  "原音范围 {value0}—{value1}  秒": [
    "Source audio range {value0}–{value1} seconds",
    "Intervalo del audio original {value0}–{value1} segundos"
  ],
  "2. 明确选择文档内的局部范围": [
    "2. Explicitly choose a local range in the document",
    "2. Elegir explícitamente un intervalo local del documento"
  ],
  "文档开始 / 秒": [
    "Document start / seconds",
    "Inicio en el documento / segundos"
  ],
  "局部文档开始秒": [
    "Local document start in seconds",
    "Inicio local en el documento en segundos"
  ],
  "文档结束 / 秒": [
    "Document end / seconds",
    "Fin en el documento / segundos"
  ],
  "局部文档结束秒": [
    "Local document end in seconds",
    "Fin local en el documento en segundos"
  ],
  "按此范围提交同源局部转录": [
    "Submit a local transcription from the same source for this range",
    "Enviar una transcripción local del mismo audio para este intervalo"
  ],
  "实际文档范围 [{value0}, {value1}) 秒；对应原音 {value2}—{value3}  秒，原音偏移只加一次。比较与采纳使用同一采样范围。": [
    "Actual document range [{value0}, {value1}) seconds, corresponding to source audio {value2}–{value3} seconds. The source offset is applied once. Comparison and application use the same sample-aligned range.",
    "Intervalo real del documento [{value0}, {value1}) segundos, correspondiente al audio original {value2}–{value3} segundos. El desplazamiento del audio se aplica una sola vez. La comparación y la aplicación usan el mismo intervalo ajustado a muestras."
  ],
  "局部音频转录需要桌面版；已有合法原始快照仍可在当前工程内比较。": [
    "Local audio transcription requires the desktop app. Existing valid raw snapshots can still be compared within this project.",
    "La transcripción local de audio requiere la aplicación de escritorio. Las instantáneas originales válidas existentes se pueden comparar en este proyecto."
  ],
  "已提交本次局部任务，可在上方任务区刷新、取消或明确重试。完成后仍需手动选择候选。": [
    "Local task submitted. Refresh, cancel or explicitly retry it in the task area above. You must still select a candidate manually after completion.",
    "Tarea local enviada. Puedes actualizarla, cancelarla o reintentarla explícitamente en el área superior de tareas. Al terminar, aún debes seleccionar una propuesta manualmente."
  ],
  "任务标识": [
    "Task ID",
    "ID de tarea"
  ],
  "3. 选择已保存的候选原始转录": [
    "3. Select a saved raw transcription candidate",
    "3. Seleccionar una propuesta de transcripción original guardada"
  ],
  "局部候选原始快照": [
    "Local candidate raw snapshot",
    "Instantánea original de propuesta local"
  ],
  "请选择，不会自动使用最新结果": [
    "Choose explicitly; the latest result is not selected automatically",
    "Elige explícitamente; el último resultado no se selecciona automáticamente"
  ],
  " · 原音 {value0}—{value1}秒": [
    " · source audio {value0}–{value1} seconds",
    " · audio original {value0}–{value1} segundos"
  ],
  "比较固定基准与所选原始结果": [
    "Compare fixed baseline with selected raw result",
    "Comparar la base fijada con el resultado original seleccionado"
  ],
  "刷新当前转录结果": [
    "Refresh current transcription result",
    "Actualizar el resultado de transcripción actual"
  ],
  "当前工程没有带完整来源记录的原始转录快照。": [
    "This project has no raw transcription snapshot with complete source records.",
    "Este proyecto no tiene instantáneas originales de transcripción con registro de origen completo."
  ],
  "查看所选候选原始窗口内的全部音符": [
    "View all notes in the selected candidate's original window",
    "Ver todas las notas de la ventana original de la propuesta seleccionada"
  ],
  "此处为候选自己的窗口内秒数，尚未比较或采纳。跨界结果会明确拒绝，不裁剪成可用音符。": [
    "These times are relative to the candidate's own window. No comparison or application has occurred yet. Boundary-crossing results are rejected, not trimmed into usable notes.",
    "Estos tiempos son relativos a la ventana propia de la propuesta. Aún no se ha comparado ni aplicado nada. Los resultados que cruzan límites se rechazan; no se recortan para convertirlos en notas utilizables."
  ],
  "候选原始音符（窗口内秒）": [
    "Candidate raw notes (window-relative seconds)",
    "Notas originales propuestas (segundos relativos a la ventana)"
  ],
  "4. 逐项选择动作与目标声部": [
    "4. Choose each action and target voice",
    "4. Elegir cada acción y su voz de destino"
  ],
  "{value0}  当前表格保留供查看，不能据此提交。": [
    "{value0} This table remains for viewing only and cannot be submitted.",
    "{value0} Esta tabla se conserva solo para consulta y no se puede enviar."
  ],
  "旧音符只有完整落在半开选区内才可删除或替换；范围外与跨界音符保留原字段和顺序。候选时间已由比较器平移到基准文档秒数，界面不再叠加偏移。": [
    "Old notes can be deleted or replaced only when fully inside the half-open selection. Notes outside or crossing its boundaries retain their fields and order. Candidate times have already been shifted to baseline document seconds; the interface adds no further offset.",
    "Las notas antiguas solo se pueden eliminar o sustituir si están completamente dentro del intervalo semiabierto. Las notas externas o que cruzan límites conservan sus campos y orden. Los tiempos propuestos ya se han trasladado a los segundos del documento base; la interfaz no añade otro desplazamiento."
  ],
  "创建候选会使新文档的独立谱面失效，旧固定谱面保留。踏板原样保留，改音可能改变选区外延音或尾音；这里不保证范围外声音完全相同。": [
    "Creating a candidate invalidates the new document's separate score; the old fixed score is preserved. Pedals are unchanged, but note edits may affect sustain or tails outside the selection. Sound outside the range is not guaranteed to be identical.",
    "Crear una propuesta invalida la partitura independiente del documento nuevo; se conserva la partitura fijada anterior. Los pedales no cambian, pero editar notas puede afectar resonancias o colas fuera de la selección. No se garantiza un sonido idéntico fuera del intervalo."
  ],
  "范围内可选旧音符": [
    "Selectable old notes within range",
    "Notas antiguas seleccionables dentro del intervalo"
  ],
  "旧音符 #": [
    "Old note #",
    "Nota antigua n.º "
  ],
  " 的动作": [
    " action",
    " · acción"
  ],
  "旧音符 {value0} 动作": [
    "Action for old note {value0}",
    "Acción para la nota antigua {value0}"
  ],
  "保留，不提交动作": [
    "Keep; submit no action",
    "Conservar; no enviar acción"
  ],
  "明确删除": [
    "Delete explicitly",
    "Eliminar explícitamente"
  ],
  "明确替换": [
    "Replace explicitly",
    "Sustituir explícitamente"
  ],
  "{value0}{value1}  个邻近备选，均未自动选择。": [
    "{value0}{value1} nearby candidates; none selected automatically.",
    "{value0}{value1} propuestas cercanas; ninguna se ha seleccionado automáticamente."
  ],
  "存在歧义 · ": [
    "Ambiguous · ",
    "Ambigüedad · "
  ],
  "替换候选序号": [
    "Replacement candidate number",
    "Número de propuesta de sustitución"
  ],
  "旧音符 {value0} 替换候选序号": [
    "Replacement candidate number for old note {value0}",
    "Número de propuesta de sustitución para la nota antigua {value0}"
  ],
  "按下方候选表的 # 填写": [
    "Use the # from the candidate table below",
    "Usa el n.º de la tabla de propuestas de abajo"
  ],
  "目标原声部": [
    "Existing target voice",
    "Voz de destino existente"
  ],
  "旧音符 {value0} 目标声部": [
    "Target voice for old note {value0}",
    "Voz de destino de la nota antigua {value0}"
  ],
  "请明确选择原有声部": [
    "Choose an existing voice explicitly",
    "Elige explícitamente una voz existente"
  ],
  "锁定旧音符（只读）": [
    "Locked old notes (read-only)",
    "Notas antiguas bloqueadas (solo lectura)"
  ],
  "跨越选区边界，禁止删除或替换": [
    "Crosses the selection boundary; deletion and replacement are blocked",
    "Cruza el límite de selección; no se puede eliminar ni sustituir"
  ],
  "在选区外，保持原样": [
    "Outside the selection; unchanged",
    "Fuera de la selección; sin cambios"
  ],
  "全部候选音符（基准文档秒）": [
    "All candidate notes (baseline document seconds)",
    "Todas las notas propuestas (segundos del documento base)"
  ],
  "新增候选音符 {value0}": [
    "Add candidate note {value0}",
    "Añadir la nota propuesta {value0}"
  ],
  "明确新增此音符": [
    "Add this note explicitly",
    "Añadir esta nota explícitamente"
  ],
  "候选跨越选区边界，只读保留，不裁剪或采纳。": [
    "This candidate crosses the selection boundary. It remains read-only and is not trimmed or applied.",
    "Esta propuesta cruza el límite de selección. Se conserva en solo lectura y no se recorta ni aplica."
  ],
  "此候选已用于替换，不能再次新增。": [
    "This candidate is used for a replacement and cannot also be added.",
    "Esta propuesta se usa en una sustitución y no se puede añadir también."
  ],
  "新增候选 {value0} 目标声部": [
    "Target voice for added candidate {value0}",
    "Voz de destino para la propuesta añadida {value0}"
  ],
  "查看全部邻近建议与歧义（{value0}  条，非自动采纳）": [
    "View all nearby suggestions and ambiguities ({value0}; not applied automatically)",
    "Ver todas las sugerencias cercanas y ambigüedades ({value0}; no se aplican automáticamente)"
  ],
  "{value0}  起点窗口 ±{value1}  秒，音高窗口 ±{value2}  cent；仍须明确选择目标声部。": [
    "{value0} Onset window ±{value1} seconds; pitch window ±{value2} cents. You must still choose the target voice explicitly.",
    "{value0} Margen de inicio ±{value1} segundos; margen de altura ±{value2} cents. Aún debes elegir explícitamente la voz de destino."
  ],
  "邻近窗口搜索已完成；不等于音符质量通过。": [
    "Nearby-window search completed; this does not verify note quality.",
    "Búsqueda en la ventana cercana completada; esto no verifica la calidad de las notas."
  ],
  "邻近搜索过密，未完成，已撤回全部建议；原音符表仍完整，可缩小范围或手动选择。": [
    "Nearby search was too dense to finish, so all suggestions were withdrawn. The full original note table remains; narrow the range or choose manually.",
    "La búsqueda cercana era demasiado densa y no terminó; se retiraron todas las sugerencias. La tabla original sigue completa; reduce el intervalo o elige manualmente."
  ],
  "原音符": [
    "Original note",
    "Nota original"
  ],
  "候选": [
    "Candidate",
    "Propuesta"
  ],
  "起点差 / 秒": [
    "Onset difference / seconds",
    "Diferencia de inicio / segundos"
  ],
  "时长差 / 秒": [
    "Duration difference / seconds",
    "Diferencia de duración / segundos"
  ],
  "音高差 / cent": [
    "Pitch difference / cents",
    "Diferencia de altura / cents"
  ],
  "歧义": [
    "Ambiguity",
    "Ambigüedad"
  ],
  "有多个可能，需手动判断": [
    "Multiple possibilities; decide manually",
    "Varias posibilidades; decide manualmente"
  ],
  "邻近备选，仍未选择": [
    "Nearby candidate; not selected",
    "Propuesta cercana; sin seleccionar"
  ],
  "局部建议分页": [
    "Local suggestion pagination",
    "Paginación de sugerencias locales"
  ],
  "上一页建议": [
    "Previous suggestions",
    "Sugerencias anteriores"
  ],
  "第 {value0} / {value1}  页，共 {value2}  条": [
    "Page {value0} of {value1} · {value2} suggestions",
    "Página {value0} de {value1} · {value2} sugerencias"
  ],
  "下一页建议": [
    "Next suggestions",
    "Sugerencias siguientes"
  ],
  "独立候选名称": [
    "Independent candidate name",
    "Nombre de la propuesta independiente"
  ],
  "局部采纳候选名称": [
    "Local change candidate name",
    "Nombre de la propuesta de cambios locales"
  ],
  "按所选 {value0}  项创建独立候选": [
    "Create an independent candidate from {value0} selected actions",
    "Crear una propuesta independiente con {value0} acciones seleccionadas"
  ],
  "清空全部动作": [
    "Clear all actions",
    "Borrar todas las acciones"
  ],
  "原分支、兄弟分支和原始结果不覆盖；提交前若工程版本变化，必须重新比较与选择。": [
    "The original branch, sibling branches and raw results are not overwritten. If the project version changes before submission, compare and choose again.",
    "No se sobrescriben la rama original, las ramas hermanas ni los resultados originales. Si la versión del proyecto cambia antes del envío, debes volver a comparar y elegir."
  ],
  "旧音符 #{number} 的动作": [
    "Action for old note #{number}",
    "Acción para la nota antigua n.º {number}"
  ],
  "此文档没有原录音；可使用参考音色试听。": [
    "This document has no original recording; use the reference tone to audition it.",
    "Este documento no tiene grabación original; puedes escucharlo con el timbre de referencia."
  ]
};

export default notes;

