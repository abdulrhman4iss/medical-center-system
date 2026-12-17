import django.core.validators
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('services', '0007_labrequest_insurance_card_number_and_more'),
    ]

    operations = [
        migrations.AddField(
            model_name='medicine',
            name='packets_per_carton',
            field=models.PositiveIntegerField(
                default=1,
                validators=[django.core.validators.MinValueValidator(1)],
                verbose_name='باكتات في الكرتون'),
        ),
        migrations.AddField(
            model_name='medicine',
            name='strips_per_packet',
            field=models.PositiveIntegerField(
                default=1,
                validators=[django.core.validators.MinValueValidator(1)],
                verbose_name='أشرطة في الباكت'),
        ),
        migrations.AddField(
            model_name='medicine',
            name='pills_per_strip',
            field=models.PositiveIntegerField(
                default=1,
                validators=[django.core.validators.MinValueValidator(1)],
                verbose_name='حبات في الشريط'),
        ),
        migrations.AlterField(
            model_name='medicine',
            name='quantity',
            field=models.DecimalField(
                decimal_places=4, default=0, max_digits=18,
                validators=[django.core.validators.MinValueValidator(0)],
                verbose_name='المخزون (باكت)'),
        ),
        migrations.AlterField(
            model_name='medicine',
            name='purchase_price',
            field=models.DecimalField(
                decimal_places=2, default=0, max_digits=18,
                validators=[django.core.validators.MinValueValidator(0)],
                verbose_name='سعر شراء الباكت'),
        ),
        migrations.AlterField(
            model_name='medicine',
            name='sale_price',
            field=models.DecimalField(
                decimal_places=2, default=0, max_digits=18,
                validators=[django.core.validators.MinValueValidator(0)],
                verbose_name='سعر بيع الباكت'),
        ),
        migrations.AddField(
            model_name='pharmacyinvoiceitem',
            name='unit',
            field=models.CharField(
                choices=[('كرتون', 'كرتون'), ('باكت', 'باكت'),
                         ('شريط', 'شريط'), ('حبة', 'حبة'),
                         ('نص حبة', 'نص حبة')],
                default='باكت', max_length=20, verbose_name='الوحدة'),
        ),
        migrations.AlterField(
            model_name='pharmacyinvoiceitem',
            name='sale_price',
            field=models.DecimalField(
                decimal_places=2, default=0, max_digits=18,
                validators=[django.core.validators.MinValueValidator(0)],
                verbose_name='سعر الوحدة'),
        ),
        # Legacy medicines: unit_contains was strips inside the packet.
        migrations.RunSQL(
            "UPDATE services_medicine SET strips_per_packet = unit_contains "
            "WHERE unit_contains > 1",
            migrations.RunSQL.noop),
    ]
