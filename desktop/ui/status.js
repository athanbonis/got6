// The app calls this (push_status in main.rs) while Got6 starts, after it stops, or when another one runs.
// button: the label of the button that starts Got6 again, or null for none.
function showStatus(title, text, button) {
  const heading = document.getElementById("title")
  heading.textContent = title
  heading.hidden = !title
  document.getElementById("status").textContent = text
  const restart = document.getElementById("restart")
  restart.textContent = button || ""
  restart.hidden = !button
}
