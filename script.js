// Wait for DOM to be ready
document.addEventListener('DOMContentLoaded', () => {
  // Initialize UI state
  applyAutoTheme();
  
  // Setup quality change handlers
  document.getElementById('qualityPreset').addEventListener('change', function() {
    const preset = this.value;
    const options = {
      standard: { bitrate: 8000000, fps: 30 },
      high: { bitrate: 12000000, fps: 60 },
      ultra: { bitrate: 16000000, fps: 60 }
    };
    
    currentQualitySettings = options[preset];
  });
  
  // Initialize quality settings
  currentQualitySettings = {
    bitrate: 8000000,
    fps: 30
  };
  
  // Initialize canvas sizes
  const sysCanvas = document.getElementById('systemVisualizer');
  if (sysCanvas) {
    sysCanvas.width = sysCanvas.offsetWidth;
    sysCanvas.height = sysCanvas.offsetHeight;
  }
  
  // Initialize preview video element
  const preview = document.getElementById('preview');
  if (!preview) {
    console.error('Preview element not found');
  } else {
    preview.style.display = 'block';
  }
  
  // Check if recording is supported
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    alert('Screen recording is not supported in your browser');
    startBtn.disabled = true;
    return;
  }
  
  // Initialize buttons
  stopBtn.disabled = true;
  pauseBtn.disabled = true;
  resumeBtn.disabled = true;
});

// DOM Elements
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const pauseBtn = document.getElementById('pauseBtn');
const resumeBtn = document.getElementById('resumeBtn');
const timerEl = document.getElementById('timer');
const statusText = document.getElementById('statusText');
const preview = document.getElementById('preview');
const lastRecording = document.getElementById('lastRecording');
const lastVideo = document.getElementById('lastVideo');
const downloadLink = document.getElementById('downloadLink');
const systemAudio = document.getElementById('systemAudio');
const systemMeter = document.getElementById('systemMeter');

// Initialize state
let mediaRecorder = null;
let recordedChunks = [];
let stream = null;
let timerInterval = null;
let startTime = null;
let pausedTime = 0;
let isPaused = false;
let audioContexts = [];
let systemSource = null;
let systemAnalyser = null;

// Helper Functions
function formatTime(ms) {
  const total = Math.floor(ms / 1000);
  const h = String(Math.floor(total / 3600)).padStart(2, '0');
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

// Audio Functions
function stopAudioMeters() {
  if (systemAnalyser && systemAnalyser._raf) {
    cancelAnimationFrame(systemAnalyser._raf);
  }
  if (systemMeter) systemMeter.style.width = '0%';
  audioContexts.forEach(ctx => ctx.close());
  audioContexts = [];
}

function startAudioMeters(displayStream) {
  stopAudioMeters();
  
  if (displayStream && displayStream.getAudioTracks().length > 0) {
    const ctx = new AudioContext();
    audioContexts.push(ctx);
    systemSource = ctx.createMediaStreamSource(displayStream);
    systemAnalyser = ctx.createAnalyser();
    systemSource.connect(systemAnalyser);
    systemAnalyser.fftSize = 2048;
    const bufferLength = systemAnalyser.frequencyBinCount;
    const timeData = new Uint8Array(bufferLength);
    const freqData = new Uint8Array(bufferLength);
    
    const canvas = document.getElementById('systemVisualizer');
    const canvasCtx = canvas.getContext('2d');
    
    function draw() {
      // Get both time and frequency data
      systemAnalyser.getByteTimeDomainData(timeData);
      systemAnalyser.getByteFrequencyData(freqData);
      
      // Calculate meter level
      const avg = freqData.reduce((a, b) => a + b, 0) / freqData.length;
      systemMeter.style.width = Math.min(100, Math.round(avg)) + '%';
      
      // Draw visualization
      const width = canvas.width;
      const height = canvas.height;
      canvasCtx.clearRect(0, 0, width, height);
      
      // Draw frequency data (spectrum)
      canvasCtx.fillStyle = '#1e1e1e';
      canvasCtx.fillRect(0, 0, width, height);
      
      const barWidth = width / bufferLength * 2.5;
      let x = 0;
      
      for (let i = 0; i < bufferLength; i++) {
        const percent = freqData[i] / 255;
        const h = percent * height;
        
        // Gradient from primary color to accent
        const gradient = canvasCtx.createLinearGradient(0, height, 0, height - h);
        gradient.addColorStop(0, '#ff3b3b');
        gradient.addColorStop(1, '#ff3b3b55');
        
        canvasCtx.fillStyle = gradient;
        canvasCtx.fillRect(x, height - h, barWidth, h);
        
        x += barWidth + 1;
        if (x > width) break;
      }
      
      // Draw time data (waveform) overlay
      canvasCtx.lineWidth = 2;
      canvasCtx.strokeStyle = '#ffffff44';
      canvasCtx.beginPath();
      
      const sliceWidth = width / bufferLength;
      x = 0;
      
      for (let i = 0; i < bufferLength; i++) {
        const v = timeData[i] / 128.0;
        const y = v * height / 2;
        
        if (i === 0) {
          canvasCtx.moveTo(x, y);
        } else {
          canvasCtx.lineTo(x, y);
        }
        
        x += sliceWidth;
      }
      
      canvasCtx.lineTo(width, height / 2);
      canvasCtx.stroke();
      
      systemAnalyser._raf = requestAnimationFrame(draw);
    }
    draw();
  }
}

async function getCombinedStream() {
  try {
    // Get quality settings
    const qualityPreset = document.getElementById('qualityPreset').value;
    const resolutionScale = parseFloat(document.getElementById('resolutionScale').value);
    
    // Configure video constraints based on quality preset
    const videoConstraints = {
      frameRate: {
        ideal: qualityPreset === 'standard' ? 30 : 60
      }
    };

    // Get screen stream with optional system audio
    const displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: videoConstraints,
      audio: systemAudio.checked
    });

    // Apply resolution scaling if needed
    if (resolutionScale !== 1) {
      const videoTrack = displayStream.getVideoTracks()[0];
      const { width, height } = videoTrack.getSettings();
      
      const scaler = new MediaStreamTrackProcessor({ track: videoTrack });
      const generator = new MediaStreamTrackGenerator({ kind: 'video' });
      
      const transformer = new TransformStream({
        transform(videoFrame, controller) {
          const scaledWidth = Math.round(width * resolutionScale);
          const scaledHeight = Math.round(height * resolutionScale);
          
          const canvas = new OffscreenCanvas(scaledWidth, scaledHeight);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(videoFrame, 0, 0, scaledWidth, scaledHeight);
          
          const scaledFrame = new VideoFrame(canvas, {
            timestamp: videoFrame.timestamp,
            duration: videoFrame.duration
          });
          
          videoFrame.close();
          controller.enqueue(scaledFrame);
        }
      });
      
      scaler.readable
        .pipeThrough(transformer)
        .pipeTo(generator.writable);
      
      const scaledStream = new MediaStream([generator]);
      displayStream.removeTrack(videoTrack);
      displayStream.addTrack(scaledStream.getVideoTracks()[0]);
    }

    // Start audio meters
    startAudioMeters(displayStream);

    // Return display stream
    return displayStream;
  } catch (e) {
    console.error('Failed to get media stream:', e);
    throw e;
  }
}

// Timer Functions
function startTimer() {
  startTime = Date.now() - pausedTime;
  timerEl.textContent = formatTime(pausedTime);
  timerInterval = setInterval(() => {
    if (!isPaused) {
      timerEl.textContent = formatTime(Date.now() - startTime);
    }
  }, 500);
}

function stopTimer() {
  clearInterval(timerInterval);
  timerInterval = null;
  pausedTime = 0;
  isPaused = false;
  timerEl.textContent = '00:00:00';
}

function pauseTimer() {
  isPaused = true;
  pausedTime = Date.now() - startTime;
}

function resumeTimer() {
  isPaused = false;
  startTime = Date.now() - pausedTime;
}

// Recording Functions
function setRecordingState(isRecording) {
  if (isRecording) {
    statusText.textContent = 'Recording';
    document.body.classList.add('is-recording');
    startBtn.disabled = true;
    stopBtn.disabled = false;
    pauseBtn.disabled = false;
    resumeBtn.disabled = true;
  } else {
    statusText.textContent = 'Ready to Record';
    document.body.classList.remove('is-recording');
    startBtn.disabled = false;
    stopBtn.disabled = true;
    pauseBtn.disabled = true;
    resumeBtn.disabled = true;
    stopAudioMeters();
  }
}

async function showLastRecording(url) {
  try {
    // Set video source and show container
    lastVideo.src = url;
    lastRecording.style.display = 'block';
    downloadLink.style.display = 'block';

    // Wait for video metadata to load
    await new Promise((resolve) => {
      lastVideo.onloadedmetadata = resolve;
    });

    // Update video details
    const duration = formatTime(Date.now() - startTime);
    document.getElementById('recordingDuration').textContent = duration;
    document.getElementById('recordingResolution').textContent = `${lastVideo.videoWidth} × ${lastVideo.videoHeight}`;

    // Create download link functionality
    downloadLink.href = url;
    downloadLink.download = `screen_recording_${Date.now()}.webm`;
  } catch (error) {
    console.error('Error showing recording:', error);
    alert('Error loading recording: ' + error.message);
  }
}

// Button Event Handlers
startBtn.onclick = async () => {
  try {
    // Reset recording state
    recordedChunks = [];
    lastRecording.style.display = 'none';
    downloadLink.style.display = 'none';
    
    // Get the media stream
    stream = await getCombinedStream();
    if (!stream) {
      throw new Error('No stream available');
    }
    
    // Show preview
    preview.srcObject = stream;
    preview.style.display = 'block';
    try {
      await preview.play();
    } catch (err) {
      console.error('Preview play failed:', err);
      // Continue even if preview fails
    }
    
    // Create MediaRecorder with high quality options
    let options = {};
    if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9')) {
      options = { 
        mimeType: 'video/webm;codecs=vp9',
        videoBitsPerSecond: 12000000, // Increased bitrate for better quality
        frameRate: 60 // Target 60 FPS
      };
    } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8')) {
      options = { 
        mimeType: 'video/webm;codecs=vp8',
        videoBitsPerSecond: 12000000,
        frameRate: 60
      };
    } else if (MediaRecorder.isTypeSupported('video/webm')) {
      options = { 
        mimeType: 'video/webm',
        videoBitsPerSecond: 12000000,
        frameRate: 60
      };
    }
    
    try {
      mediaRecorder = new MediaRecorder(stream, options);
    } catch (e) {
      console.error('Failed to create MediaRecorder:', e);
      mediaRecorder = new MediaRecorder(stream);
    }
    
    // Set up MediaRecorder event handlers
    mediaRecorder.ondataavailable = e => {
      if (e.data.size > 0) recordedChunks.push(e.data);
    };
    
    mediaRecorder.onstop = async () => {
      try {
        const blob = new Blob(recordedChunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        
        // Show the recorded video
        await showLastRecording(url);
        
        // Clean up streams properly
        if (stream) {
          stream.getTracks().forEach(track => track.stop());
          stream = null;
        }
        if (preview.srcObject) {
          const previewStream = preview.srcObject;
          previewStream.getTracks().forEach(track => track.stop());
          preview.srcObject = null;
        }
        
        setRecordingState(false);
        stopTimer();
      } catch (error) {
        console.error('Error in stop handler:', error);
        setRecordingState(false);
        alert('Failed to process recording: ' + error.message);
      }
    };
    
    mediaRecorder.onpause = () => {
      pauseBtn.disabled = true;
      resumeBtn.disabled = false;
      pauseTimer();
      statusText.textContent = 'Paused';
    };
    
    mediaRecorder.onresume = () => {
      pauseBtn.disabled = false;
      resumeBtn.disabled = true;
      resumeTimer();
      statusText.textContent = 'Recording';
    };
    
    // Update UI state and start recording
    setRecordingState(true);
    stopTimer();
    startTimer();
    mediaRecorder.start();
    
  } catch (err) {
    console.error('Failed to start recording:', err);
    alert('Failed to start recording: ' + err.message);
    setRecordingState(false);
    stopTimer();
  }
};

pauseBtn.onclick = () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.pause();
  }
};

resumeBtn.onclick = () => {
  if (mediaRecorder && mediaRecorder.state === 'paused') {
    mediaRecorder.resume();
  }
};

stopBtn.onclick = () => {
  stopBtn.disabled = true;
  startBtn.disabled = false;
  pauseBtn.disabled = true;
  resumeBtn.disabled = true;
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
};

// Hotkeys
document.addEventListener('keydown', e => {
  if (e.ctrlKey && e.altKey && e.code === 'KeyR') {
    if (startBtn.disabled) {
      stopBtn.click();
    } else {
      startBtn.click();
    }
    e.preventDefault();
  }
  if (e.ctrlKey && e.altKey && e.code === 'KeyP') {
    if (!pauseBtn.disabled) {
      pauseBtn.click();
    } else if (!resumeBtn.disabled) {
      resumeBtn.click();
    }
    e.preventDefault();
  }
});

// Theme Detection
function applyAutoTheme() {
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    document.body.classList.add('light');
  } else {
    document.body.classList.remove('light');
  }
}
applyAutoTheme();
window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyAutoTheme);
