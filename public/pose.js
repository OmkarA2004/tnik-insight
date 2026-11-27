export function drawDockingPose(canvas, pose) {
  const context = canvas.getContext("2d");
  const {width, height} = canvas;
  const center = pose.atoms.reduce((sum, atom) => sum.map((n, i) => n + atom.xyz[i] / pose.atoms.length), [0, 0, 0]);
  const extent = Math.max(1, ...pose.atoms.map(atom => Math.hypot(...atom.xyz.map((n, i) => n - center[i]))));
  const colors = {C:"#21564d", N:"#2858cc", O:"#c83c46", S:"#a36a00", F:"#2b8040", Cl:"#2b8040", Br:"#8a3c2c", I:"#8047a2"};
  let yaw = .45;
  let pitch = .4;
  let drag = null;
  function project(xyz) {
    const [x,y,z] = xyz.map((n,i) => n - center[i]);
    const u = x*Math.cos(yaw) + z*Math.sin(yaw);
    const w = z*Math.cos(yaw) - x*Math.sin(yaw);
    const v = y*Math.cos(pitch) - w*Math.sin(pitch);
    const depth = y*Math.sin(pitch) + w*Math.cos(pitch);
    const scale = Math.min(width,height) / (2*(extent + 3.5));
    return [width/2 + u*scale,height/2 - v*scale,depth];
  }
  function render() {
    context.fillStyle = "#edf7f4";
    context.fillRect(0,0,width,height);
    const projected = pose.atoms.map(atom => project(atom.xyz));
    const items = pose.pocket.map(xyz => {
      const [x,y,z] = project(xyz);
      return {z, draw() {
        context.fillStyle = "#a9c0b9aa";
        context.beginPath(); context.arc(x,y,3,0,Math.PI*2); context.fill();
      }};
    });
    for (const [a,b] of pose.bonds) {
      const [x1,y1,z1] = projected[a], [x2,y2,z2] = projected[b];
      items.push({z:(z1+z2)/2, draw() {
        context.strokeStyle = "#47645d"; context.lineWidth = 4; context.lineCap = "round";
        context.beginPath(); context.moveTo(x1,y1); context.lineTo(x2,y2); context.stroke();
      }});
    }
    projected.forEach(([x,y,z], index) => items.push({z, draw() {
      const symbol = pose.atoms[index].element;
      context.fillStyle = colors[symbol] || "#634b75";
      context.beginPath(); context.arc(x,y,8,0,Math.PI*2); context.fill();
      context.fillStyle = "white"; context.font = "bold 9px system-ui";
      context.textAlign = "center"; context.textBaseline = "middle"; context.fillText(symbol,x,y);
    }}));
    items.sort((a,b) => a.z-b.z).forEach(item => item.draw());
  }
  canvas.onpointerdown = event => {
    drag = [event.clientX,event.clientY];
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = event => {
    if (!drag) return;
    yaw += (event.clientX-drag[0])*.015; pitch += (event.clientY-drag[1])*.015;
    drag = [event.clientX,event.clientY];
    render();
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.onkeydown = event => {
    const angle = {ArrowLeft:[-.15,0], ArrowRight:[.15,0], ArrowUp:[0,-.15], ArrowDown:[0,.15]}[event.key];
    if (!angle) return;
    event.preventDefault();
    yaw += angle[0]; pitch += angle[1]; render();
  };
  render();
}
