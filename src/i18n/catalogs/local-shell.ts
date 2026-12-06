import type {MessageCatalog} from '../core';

const messages:MessageCatalog={
  '本机工作区不可用':['Local workspace unavailable','Espacio de trabajo local no disponible'],
  '音频：最多 64 MiB、300 秒；MIDI：最多 1 MiB。单次转录最多 180 秒。':[
    'Audio: up to 64 MiB and 300 seconds. MIDI: up to 1 MiB. Each transcription segment is limited to 180 seconds.',
    'Audio: hasta 64 MiB y 300 segundos. MIDI: hasta 1 MiB. Cada fragmento de transcripción se limita a 180 segundos.'
  ],
  '导入后选择对应分类，一键生成、试听与下载。':[
    'After importing, choose a category to generate, listen and download.',
    'Después de importar, elige una categoría para generar, escuchar y descargar.'
  ],
  '真人吉他转录实测':['Guitar transcription test','Prueba de transcripción de guitarra'],
  '四段录音、参考标注与原始预测':['Four recordings, reference notes and raw predictions','Cuatro grabaciones, notas de referencia y predicciones originales'],
  '选择原曲':['Choose audio','Elegir audio'],
  '选择原曲，开始校订':['Choose audio to start editing','Elige audio para empezar a corregir'],
  '正在读取本机工程…':['Loading local projects…','Cargando los proyectos locales…'],
  '本机工作区尚未就绪，请稍后重试。':['The local workspace is not ready. Try again shortly.','El espacio de trabajo local aún no está listo. Inténtalo de nuevo en un momento.'],
  '文件在此浏览器读取、计算与生成，不上传服务器。请选择有权使用的音频；MIDI 可直接进入音符校订。':[
    'Files are read, processed and generated in this browser, without uploading. Choose audio you have permission to use; MIDI can go straight to note editing.',
    'Los archivos se leen, procesan y generan en este navegador, sin subirlos al servidor. Elige audio que tengas permiso para usar; los archivos MIDI pueden pasar directamente a la edición de notas.'
  ],
  '选择本机音频':['Choose local audio','Elegir audio del dispositivo'],
  '选择本机 MIDI':['Choose local MIDI','Elegir MIDI del dispositivo'],
  '· 已在本机读取':['· Read locally','· Leído en este dispositivo'],
  ' · {count} 个文件':[' · {count} files',' · {count} archivos'],
  '此处列出本次页面内生成的文件，关闭或刷新后列表会清空。请下载到设备；已下载文件不受影响。':[
    'These files were generated during this page visit. Closing or refreshing clears this list. Download them to your device; files already downloaded are unaffected.',
    'Estos archivos se generaron durante esta visita. Cerrar o recargar la página vacía esta lista. Descárgalos al dispositivo; los archivos ya descargados no se ven afectados.'
  ],
  '本机生成完成后，文件会显示在这里。':['Files appear here once local generation finishes.','Los archivos aparecerán aquí cuando termine la generación local.'],
  '已在本机生成':['Generated locally','Generado en este dispositivo'],
  '本机处理':['Local processing','Procesamiento local'],
  '正在打开本机工作区…':['Opening the local workspace…','Abriendo el espacio de trabajo local…'],
  '暂无本机工程，请选择原曲或恢复工程包。':['No local projects yet. Choose audio or restore a project package.','Todavía no hay proyectos locales. Elige audio o restaura un paquete del proyecto.'],
  '已保存到此浏览器':['Saved in this browser','Guardado en este navegador'],
  '正在本机保存':['Saving locally','Guardando en este dispositivo'],
  '本机保存失败':['Local save failed','Error al guardar en este dispositivo'],
  '音频与计算留在本机。工程保存在此浏览器，清除网站数据会移除；下载工程包可备份。':[
    'Audio and processing stay on your device. Projects are saved in this browser; clearing site data removes them. Download a project package for backup.',
    'El audio y el procesamiento permanecen en tu dispositivo. Los proyectos se guardan en este navegador; borrar los datos del sitio los elimina. Descarga un paquete del proyecto como copia de seguridad.'
  ],
  '暂时无法打开本机工作区':['The local workspace could not be opened','No se pudo abrir el espacio de trabajo local'],
  '请确认浏览器允许此网站存储数据，再重新打开页面；不要清除网站数据，以免移除尚未备份的本机工程。':[
    'Check that your browser allows this site to store data, then reopen the page. Avoid clearing site data, which would remove local projects that are not backed up.',
    'Comprueba que el navegador permita almacenar datos a este sitio y vuelve a abrir la página. Evita borrar los datos del sitio, ya que eliminaría los proyectos locales sin copia de seguridad.'
  ],
  '重新打开':['Reopen','Volver a abrir'],
  '读取与转录':['Read and transcribe','Leer y transcribir'],
  '正在本机保存原始结果':['Saving the raw result locally','Guardando el resultado original en el dispositivo'],
  '原始结果正在本机保存，请等待完成':['The raw result is being saved locally. Please wait.','El resultado original se está guardando en el dispositivo. Espera a que termine.'],
  '生成五线谱并打印／另存 PDF':['Create score and print / save as PDF','Crear partitura e imprimir / guardar como PDF'],
  '本机导入与转录':['Local import and transcription','Importación y transcripción locales'],
  '音频在本浏览器读取后，选择片段并在本机转录；MIDI 可直接进入音符校订。音频最长 300 秒，单次转录最多 180 秒。':[
    'Read audio in this browser, choose a segment and transcribe it locally. MIDI can go straight to note editing. Audio can be up to 300 seconds; a transcription range is limited to 180 seconds.',
    'Lee el audio en este navegador, elige un fragmento y transcríbelo en tu dispositivo. Los archivos MIDI pueden pasar directamente a la edición de notas. El audio puede durar hasta 300 segundos; cada intervalo de transcripción se limita a 180 segundos.'
  ],
  '旋律手稿':['Melody study','Estudio melódico'],
  '同一段旋律 · 五线谱与简谱示意':['One melody · staff and numbered notation','Una melodía · pentagrama y notación numérica'],
  '把原曲转成乐谱':['Turn audio into sheet music','Convierte audio en partituras'],
  '导入音频或 MIDI，在本机校订音符，制作钢琴谱、古筝谱或游戏谱。':[
    'Import audio or MIDI, edit notes on your device and create piano, guzheng or game scores.',
    'Importa audio o MIDI, edita las notas en tu dispositivo y crea partituras de piano, guzheng o juegos.'
  ],
  '选一种谱面，直接开始。':['Choose a score type to begin.','Elige una partitura para empezar.'],
  '查看谱面示例':['View score example','Ver ejemplo de partitura'],
};
export default messages;
