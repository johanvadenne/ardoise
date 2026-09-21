package fr.notreardoise.app;

import android.os.Bundle;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;

/**
 * Sans ceci, le contenu web reste toujours en thème clair, même quand le
 * téléphone est en mode sombre — alors que `styles.xml` déclare déjà
 * `AppTheme.NoActionBar` en `Theme.AppCompat.DayNight.NoActionBar` (le
 * chrome natif de l'activité suit bien le système). Ce sont deux choses
 * différentes : suivre le thème système côté activité Android ne fait pas
 * remonter `prefers-color-scheme: dark` au contenu **web** affiché dans la
 * WebView, qui ne fait pas ce pont toute seule. `site/app.css` a déjà tout
 * le CSS nécessaire (`@media (prefers-color-scheme: dark)`) ; il ne
 * manquait que ce signal natif pour qu'elle le voie.
 */
public class MainActivity extends BridgeActivity {
	@Override
	public void onCreate(Bundle savedInstanceState) {
		super.onCreate(savedInstanceState);
		if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
			WebSettingsCompat.setAlgorithmicDarkeningAllowed(getBridge().getWebView().getSettings(), true);
		}
	}
}
